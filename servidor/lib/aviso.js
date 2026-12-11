// Aviso al restaurante: SMS (Twilio) + correo (Resend), con fetch nativo.
//
//   avisar(local, reserva, tipo, deps?) -> Promise<{ sms: boolean, correo: boolean }>
//   tipo: 'nueva' | 'cancelada' | 'cambio' | 'sin_confirmar' | 'recado'
//   'cambio': reserva = la NUEVA (fecha, hora, comensales, nombre, telefono, notas) + anterior:{fecha,hora,comensales}
//             con solo_notas:true = la reserva no cambia; solo se le añade la nota (SMS «NOTA EN RESERVA …»)
//             con solo_contacto:true (y solo_notas:true) = la reserva no cambia; cambian el teléfono de
//             contacto o el nombre (SMS «DATOS NUEVOS EN RESERVA … · antes: nombre · tel»);
//             contacto_anterior = 'nombre · tel' de antes
//
// Reglas:
// - NUNCA lanza. Cada canal va en su propio try/catch con su propio timeout (5 s, AbortController
//   + setTimeout) y los dos canales salen en paralelo: si uno cae, el otro sale igual.
// - Si falta el destino (telefono_aviso / email_aviso) o faltan variables de entorno, ese canal
//   devuelve false sin intentarlo.
// - Los registros de error (console.error) llevan solo tipo, id del local, canal, estado HTTP y
//   código de error del proveedor: ni claves, ni cabeceras, ni datos del cliente.
//
// CODIFICACIÓN DEL SMS (decisión documentada):
//   Los textos del plan llevan '·', 'á', 'ó', '…', que NO son GSM-7. Un solo carácter fuera de
//   GSM-7 pasa el mensaje entero a UCS-2: 70 caracteres en 1 segmento, 67 por segmento si se
//   concatena. Se mantienen los textos EXACTOS del plan (se leen mejor en el móvil del dueño) y
//   el tope de 160, contado en UNIDADES UTF-16 (String.length), que es lo que cuenta Twilio en
//   UCS-2: un emoji vale 2. En UCS-2 eso son hasta 3 segmentos (3 x 67 = 201 >= 160), es decir,
//   hasta 3 veces el precio por SMS.
//   PENDIENTE DE DECIDIR (Vicente): con Alphanumeric Sender ID en España Twilio avisa de que la
//   concatenación puede no estar soportada; si al probar llegan cortados, la salida es normalizar a
//   GSM-7 (á→a, ·→-, …→...) y quedarse en 1 segmento de 160. Eso es cambiar solo `textoSms()`.
//
// QUÉ SE RECORTA (para no pasar de 160) — el TELÉFONO del cliente no se recorta nunca:
//   1) si no cabe, el nombre se limita a MAX_NOMBRE;
//   2) después se recortan las notas / el recado (o lo que pide, en 'sin_confirmar');
//   3) si aun así no cabe, el nombre se recorta lo que haga falta.
//   El correo lleva siempre los datos completos.

const TIMEOUT_MS = 5_000;
const MAX_SMS = 160; // unidades UTF-16
const MAX_NOMBRE = 40; // tope del nombre en el SMS cuando el mensaje no cabe
const MAX_TELEFONO = 24; // un teléfono más largo es basura: se acota para que nunca desplace al resto
const FROM_CORREO_POR_DEFECTO = 'tobook <reservas@tobook.ai>';
const ZONA = 'Europe/Madrid';

const DIAS = { Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom' };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIA_SEMANA = new Intl.DateTimeFormat('en-US', { timeZone: ZONA, weekday: 'short' });

const TIPOS = new Set(['nueva', 'cancelada', 'cambio', 'sin_confirmar', 'recado']);

// ---------------------------------------------------------------- formato

// SANEADO CENTRAL (único sitio): todo dato que llega del cliente o de la base (nombre, teléfono,
// notas, recado, comensales, fecha, nombre del local) pasa por aquí ANTES de formatear. Quita
// saltos (\r \n), tabuladores, caracteres de control C0/C1 y separadores de línea Unicode
// (U+2028/U+2029), y colapsa espacios. Además QUITA los caracteres invisibles de dirección del
// texto (bidi: U+202A-202E, U+2066-2069) y de ancho cero (U+200B-200F, U+FEFF): con ellos un
// nombre podía «dar la vuelta» al SMS o esconder texto en el móvil del dueño. Así ningún dato puede partir el SMS, colar una cabecera en
// el asunto del correo, ni fabricar una línea falsa («Teléfono: …») en el cuerpo. Los saltos
// propios del formato del cuerpo los pone correo(), nunca vienen de los datos.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const INVISIBLES = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const limpio = (v) =>
  v === undefined || v === null
    ? ''
    : String(v).replace(INVISIBLES, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();

const vacio = (v) => limpio(v) === '';

// Fecha 'YYYY-MM-DD' -> { valida, texto, dia, fecha }.
//   Válida (existe en el calendario): dia 'sáb' (en Europe/Madrid) y fecha '12-dic'.
//   Imposible (2027-02-31, 2027-02-29, mes 13, día 0…): NO se deja a Date normalizarla (daría
//   3-mar) ni se inventa día de la semana: texto = la fecha tal cual ('2027-02-31').
//   Sin forma de fecha: texto = el dato saneado y acotado (nunca desplaza al teléfono en el SMS).
const MAX_FECHA_TEXTO = 16;
function leerFecha(fecha) {
  const bruto = limpio(fecha);
  // Anclada: '2026-12-19 · Teléfono: 600…' NO es una fecha válida (sale como texto acotado).
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bruto);
  if (!m) return { valida: false, texto: cortar(bruto, MAX_FECHA_TEXTO) };
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Mediodía UTC: cae el mismo día civil en Madrid (UTC+1/+2), sin líos de cambio de hora.
  const instante = new Date(Date.UTC(anio, mes - 1, dia, 12));
  const existe =
    mes >= 1 &&
    mes <= 12 &&
    dia >= 1 &&
    !Number.isNaN(instante.getTime()) &&
    instante.getUTCFullYear() === anio &&
    instante.getUTCMonth() === mes - 1 &&
    instante.getUTCDate() === dia;
  const diaSemana = existe ? DIAS[DIA_SEMANA.format(instante)] : undefined;
  if (!diaSemana) return { valida: false, texto: m[0] };
  return { valida: true, texto: m[0], dia: diaSemana, fecha: `${dia}-${MESES[mes - 1]}` };
}

// '14:00:00' (Postgres) o '14:00' -> '14:00'. Lo que no es una hora (p. ej. «a las 9» en un
// sin_confirmar) NO se tira: sale el texto tal cual (ya saneado) y acotado, para que el
// restaurante sepa lo que pidió.
const MAX_HORA_TEXTO = 16;
function horaCorta(hora) {
  const bruto = limpio(hora);
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(bruto);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : cortar(bruto, MAX_HORA_TEXTO);
}

const pers = (n) => (vacio(n) ? '' : `${n} pers`);
const unir = (partes) => partes.filter((p) => !vacio(p)).join(' · ');

// Recorta `s` a `max` unidades UTF-16 terminando en '…', sin partir un emoji (par sustituto).
function cortar(s, max) {
  if (s.length <= max) return s;
  if (max <= 0) return '';
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return out.trimEnd() + '…';
}

// Encaja el SMS en MAX_SMS. `render(nombre, variable)` pinta el texto completo (con la etiqueta
// de la parte variable solo si variable no está vacía). Ver «QUÉ SE RECORTA» arriba.
function encajar(render, nombre, variable) {
  const completo = render(nombre, variable);
  if (completo.length <= MAX_SMS) return completo;

  const n = cortar(nombre, MAX_NOMBRE);
  if (variable) {
    const fijo = render(n, 'X').length - 1; // todo menos la parte variable
    const sitio = MAX_SMS - fijo;
    if (sitio >= 2) return render(n, cortar(variable, sitio));
  }
  const sinVariable = render(n, '');
  if (sinVariable.length <= MAX_SMS) return sinVariable;
  const sitioNombre = MAX_SMS - (render('X', '').length - 1);
  if (sitioNombre >= 2) return render(cortar(nombre, sitioNombre), '');
  return cortar(sinVariable, MAX_SMS); // inalcanzable con los topes de arriba; red de seguridad
}

function datos(reserva) {
  const r = reserva || {};
  const f = leerFecha(r.fecha);
  const hora = horaCorta(limpio(r.hora));
  const nombre = limpio(r.nombre);
  const telefono = limpio(r.telefono);
  return {
    nombre: nombre || 'Sin nombre',
    telefono: telefono || 'sin teléfono',
    // Fecha válida: 'sáb 12-dic'; imposible o rara: el texto tal cual, sin día de la semana.
    cuando: [f.valida ? `${f.dia} ${f.fecha}` : f.texto, hora].filter(Boolean).join(' '),
    pide: [f.valida ? f.dia : f.texto, hora].filter(Boolean).join(' '),
    pers: pers(limpio(r.comensales)),
    notas: limpio(r.notas),
    recado: limpio(r.recado),
    fechaIso: limpio(r.fecha),
    hora,
    // sin_confirmar tras un fallo AL GUARDAR sin respuesta clara: la base pudo guardarla.
    dudosa: r.dudosa === true,
    // 'cambio': la reserva que se ha anulado al hacer el cambio ('sáb 12-dic 14:00').
    antes: r.anterior && typeof r.anterior === 'object' ? anteriorTexto(r.anterior) : '',
    // 'cambio' solo de nota: la reserva no cambia, se le añade una nota (alergia, trona…).
    soloNotas: r.solo_notas === true,
    // 'cambio' de contacto: la reserva no cambia; el teléfono o el nombre son otros.
    soloContacto: r.solo_contacto === true,
    contactoAntes: limpio(r.contacto_anterior),
  };
}

function anteriorTexto(a) {
  const f = leerFecha(a.fecha);
  const hora = horaCorta(limpio(a.hora));
  return [f.valida ? `${f.dia} ${f.fecha}` : f.texto, hora].filter(Boolean).join(' ');
}

function textoSms(tipo, d) {
  const tel = cortar(d.telefono, MAX_TELEFONO);
  const nombre = d.nombre;
  switch (tipo) {
    case 'nueva':
      return encajar(
        (n, v) => 'tobook · ' + unir([`RESERVA ${d.cuando}`.trim(), d.pers, n, tel]) + (v ? ` · Notas: ${v}` : ''),
        nombre,
        d.notas
      );
    case 'cancelada':
      return encajar(
        (n) => 'tobook · ' + unir([`CANCELADA ${d.cuando}`.trim(), d.pers, n, tel]),
        nombre,
        ''
      );
    case 'cambio':
      if (d.soloContacto) {
        return encajar(
          (n, v) => 'tobook · ' + unir([`DATOS NUEVOS EN RESERVA ${d.cuando}`.trim(), d.pers, n, tel]) + (v ? ` · ${v}` : ''),
          nombre,
          unir([d.contactoAntes ? `antes: ${d.contactoAntes}` : '', d.notas ? `Notas: ${d.notas}` : ''])
        );
      }
      if (d.soloNotas) {
        return encajar(
          (n, v) => 'tobook · ' + unir([`NOTA EN RESERVA ${d.cuando}`.trim(), d.pers, n, tel]) + (v ? ` · Notas: ${v}` : ''),
          nombre,
          d.notas
        );
      }
      return encajar(
        (n, v) =>
          'tobook · ' + unir([`CAMBIO ${d.antes || '?'} → ${d.cuando}`.trim(), d.pers, n, tel]) + (v ? ` · Notas: ${v}` : ''),
        nombre,
        d.notas
      );
    case 'sin_confirmar':
      return encajar(
        (n, v) =>
          `tobook · LLAMAR A CLIENTE (sin confirmar${d.dudosa ? '; mirar si quedó guardada' : ''}) · ${n} · ${tel}` +
          (v ? ` · Pide: ${v}` : ''),
        nombre,
        [d.pide, d.pers].filter(Boolean).join(', ')
      );
    case 'recado':
      return encajar((n, v) => `tobook · RECADO · ${n} · ${tel}` + (v ? ` · ${v}` : ''), nombre, d.recado);
    default:
      return '';
  }
}

function correo(tipo, local, d) {
  const lineas = (pares) =>
    pares
      .filter(([, v]) => !vacio(v))
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n');
  const reservaTxt = lineas([
    ['Día', d.cuando],
    ['Fecha', d.fechaIso],
    ['Hora', d.hora],
    ['Personas', d.pers.replace(' pers', '')],
    ['Nombre', d.nombre],
    ['Teléfono', d.telefono],
    ['Notas', d.notas],
  ]);
  const pie = `\n\n— tobook · ${limpio(local?.nombre)}`.trimEnd();
  switch (tipo) {
    case 'nueva':
      return {
        subject: unir([`Nueva reserva`, d.cuando, d.pers]),
        text: `Nueva reserva hecha por teléfono con el agente.\n\n${reservaTxt}${pie}`,
      };
    case 'cancelada':
      return {
        subject: unir(['CANCELADA', d.cuando, d.pers, d.nombre]),
        text: `El cliente ha CANCELADO esta reserva.\n\n${reservaTxt}${pie}`,
      };
    case 'cambio':
      if (d.soloContacto) {
        return {
          subject: unir(['DATOS NUEVOS en reserva', d.cuando, d.pers, d.nombre]),
          text:
            'El cliente ha cambiado los datos de contacto de su reserva (teléfono o nombre). NO cambia el día, la hora ni las personas.\n' +
            (d.contactoAntes ? `Antes: ${d.contactoAntes}\n` : '') +
            `\n${reservaTxt}${pie}`,
        };
      }
      if (d.soloNotas) {
        return {
          subject: unir(['NOTA en reserva', d.cuando, d.pers, d.nombre]),
          text: `El cliente ha añadido una nota a su reserva. NO cambia el día, la hora ni las personas.\n\n${reservaTxt}${pie}`,
        };
      }
      return {
        subject: unir([`CAMBIO ${d.antes || '?'} → ${d.cuando}`, d.pers, d.nombre]),
        text:
          `El cliente ha CAMBIADO su reserva. La de antes (${d.antes || 'sin datos'}) queda ANULADA; ` +
          `esta es la que vale:\n\n${reservaTxt}${pie}`,
      };
    case 'sin_confirmar':
      return {
        subject: unir(['LLAMAR A CLIENTE (sin confirmar)', d.nombre, d.telefono]),
        text:
          'El agente NO ha podido confirmar esta reserva (fallo del sistema o datos incompletos).\n' +
          'Al cliente se le ha dicho que el restaurante le llamará para confirmar. Llámele.\n' +
          (d.dudosa
            ? 'OJO: el sistema tardó en contestar y la reserva PUEDE HABER QUEDADO GUARDADA (ocupando sitio). ' +
              'Compruébelo en la lista de reservas antes de dar la mesa a otro.\n'
            : '') +
          '\n' +
          `Lo que pedía:\n${reservaTxt}${pie}`,
      };
    case 'recado':
      return {
        subject: unir(['Recado', d.nombre, d.telefono]),
        text: `Recado tomado por el agente.\n\n${lineas([
          ['Nombre', d.nombre],
          ['Teléfono', d.telefono],
        ])}\n\nRecado:\n${d.recado || '(sin texto)'}${pie}`,
      };
    default:
      return null;
  }
}

// Teléfono de aviso -> { to } en E.164, o { motivo } si no sirve para SMS.
//   Nacional español (9 cifras) o '34…' -> +34. En España solo se aceptan MÓVILES (6xx/7xx):
//   Twilio no envía SMS a fijos (error 21614), así que un 8xx/9xx se rechaza aquí y se registra,
//   en vez de fallar mudo en Twilio. Otros países: E.164 tal cual (+ y 8-15 cifras).
//   Exportada para validar el teléfono al dar de alta un local.
export function destinoSms(telefono) {
  if (vacio(telefono)) return { motivo: 'sin_telefono_aviso' };
  let t = String(telefono).replace(/[\s.\-()]/g, '');
  if (t.startsWith('00')) t = '+' + t.slice(2);
  if (/^\d{9}$/.test(t)) t = '+34' + t;
  else if (/^34\d{9}$/.test(t)) t = '+' + t;
  if (t.startsWith('+34')) {
    if (/^\+34[67]\d{8}$/.test(t)) return { to: t };
    if (/^\+34[89]\d{8}$/.test(t)) return { motivo: 'telefono_aviso_fijo' };
    return { motivo: 'telefono_aviso_invalido' };
  }
  if (/^\+[1-9]\d{7,14}$/.test(t)) return { to: t };
  return { motivo: 'telefono_aviso_invalido' };
}

// email_aviso -> lista de destinatarios (admite varios separados por ',' o ';'). Resend: máx. 50.
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export function destinosCorreo(email) {
  if (vacio(email)) return [];
  return String(email)
    .split(/[,;]/)
    .map((e) => e.trim())
    .filter((e) => EMAIL.test(e))
    .slice(0, 50);
}

// ¿Tiene el local al menos un destino de aviso que sirva (móvil para SMS o correo válido)?
// En la fase 0 no hay panel: sin destino, el restaurante no se entera de nada. Un local así no
// puede tomar reservas (lo comprueba abrir() en comun.js; la base lo impide con un check).
export function tieneDestinoAviso(local) {
  if (!local || typeof local !== 'object') return false;
  return Boolean(destinoSms(local.telefono_aviso).to) || destinosCorreo(local.email_aviso).length > 0;
}

// TWILIO_SMS_FROM admite un remitente (número E.164 o alfanumérico «tobook») o un Messaging
// Service (MG + 32 hex). Twilio pide From o MessagingServiceSid, no los dos.
const remitenteSms = (from) =>
  /^MG[0-9a-f]{32}$/i.test(from) ? { MessagingServiceSid: from } : { From: from };

// ---------------------------------------------------------------- canales

async function conTimeout(fetchFn, url, init) {
  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { ...init, signal: ctrl.signal });
    let cuerpo = null;
    try {
      cuerpo = await res.json();
    } catch {
      /* cuerpo no JSON: da igual */
    }
    return { res, cuerpo };
  } finally {
    clearTimeout(reloj);
  }
}

function registrar(canal, contexto, detalle) {
  console.error(`[aviso] ${canal} no enviado`, { ...contexto, ...detalle });
}

async function enviarSms(local, texto, env, fetchFn, contexto) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_API_KEY: key, TWILIO_API_SECRET: secreto, TWILIO_SMS_FROM: from } = env;
  if (!texto || !sid || !key || !secreto || !from) return false;
  if (vacio(local.telefono_aviso)) return false;
  const { to, motivo } = destinoSms(local.telefono_aviso);
  if (!to) {
    // Hay teléfono pero no sirve (fijo o mal escrito): que no sea un fallo mudo.
    registrar('sms', contexto, { motivo });
    return false;
  }
  try {
    const { res, cuerpo } = await conTimeout(
      fetchFn,
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${key}:${secreto}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, ...remitenteSms(String(from).trim()), Body: texto }).toString(),
      }
    );
    if (!res.ok) {
      registrar('sms', contexto, { status: res.status, codigo: cuerpo?.code ?? null });
      return false;
    }
    return true;
  } catch (e) {
    registrar('sms', contexto, { error: e?.name === 'AbortError' ? 'timeout' : e?.name || 'error' });
    return false;
  }
}

async function enviarCorreo(local, mensaje, env, fetchFn, contexto) {
  const clave = env.RESEND_API_KEY;
  if (vacio(local.email_aviso) || !mensaje || !clave) return false;
  const to = destinosCorreo(local.email_aviso);
  if (to.length === 0) {
    registrar('correo', contexto, { motivo: 'email_aviso_invalido' });
    return false;
  }
  try {
    const { res, cuerpo } = await conTimeout(fetchFn, 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: vacio(env.AVISO_EMAIL_FROM) ? FROM_CORREO_POR_DEFECTO : env.AVISO_EMAIL_FROM,
        to,
        subject: mensaje.subject,
        text: mensaje.text,
      }),
    });
    if (!res.ok) {
      registrar('correo', contexto, { status: res.status, codigo: cuerpo?.name ?? null });
      return false;
    }
    return true;
  } catch (e) {
    registrar('correo', contexto, { error: e?.name === 'AbortError' ? 'timeout' : e?.name || 'error' });
    return false;
  }
}

// ---------------------------------------------------------------- entrada

export async function avisar(local, reserva, tipo, deps = {}) {
  try {
    if (!local || !TIPOS.has(tipo)) {
      console.error('[aviso] sin local o tipo desconocido', { tipo });
      return { sms: false, correo: false };
    }
    const fetchFn = deps.fetch ?? globalThis.fetch;
    const env = deps.env ?? process.env;
    const d = datos(reserva);
    const contexto = { tipo, local: local.id ?? null };
    const [sms, correoOk] = await Promise.all([
      enviarSms(local, textoSms(tipo, d), env, fetchFn, contexto),
      enviarCorreo(local, correo(tipo, local, d), env, fetchFn, contexto),
    ]);
    if (!sms && !correoOk) {
      // Ningún canal: nunca en silencio (falte el destino, falten variables o fallen los dos).
      console.error('[aviso] NO salió por ningún canal', {
        ...contexto,
        sms_destino: !vacio(local.telefono_aviso),
        correo_destino: !vacio(local.email_aviso),
        sms_configurado: Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY && env.TWILIO_API_SECRET && env.TWILIO_SMS_FROM),
        correo_configurado: Boolean(env.RESEND_API_KEY),
      });
    }
    return { sms, correo: correoOk };
  } catch (e) {
    console.error('[aviso] fallo inesperado', { tipo, error: e?.name || 'error' });
    return { sms: false, correo: false };
  }
}
