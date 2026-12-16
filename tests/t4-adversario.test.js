// Revisión adversaria de la Tarea 4 (aviso al restaurante). Si una prueba falla, es un
// problema real a reportar: no se borra.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { avisar } from '../servidor/lib/aviso.js';

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC_TEST',
  TWILIO_API_KEY: 'SK_TEST',
  TWILIO_API_SECRET: 'secreto-twilio',
  TWILIO_SMS_FROM: 'tobook',
  RESEND_API_KEY: 're_secreto',
};
const LOCAL = { id: 'local-1', nombre: 'La Demo', telefono_aviso: '600998877', email_aviso: 'dueno@lademo.es' };
const RESERVA = { fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233', notas: 'terraza' };
const len = (s) => Array.from(s).length;
// Abreviatura de día de la semana como palabra suelta (\b no sirve: «é» y «á» no son \w).
const DIA_SEMANA = /(?<!\p{L})(lun|mar|mié|jue|vie|sáb|dom)(?!\p{L})/u;

function crearFetch({ twilio, resend } = {}) {
  return vi.fn(async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.twilio.com/')) {
      if (twilio) return twilio(url, init);
      return new Response('{"sid":"SM1"}', { status: 201 });
    }
    if (u.startsWith('https://api.resend.com/emails')) {
      if (resend) return resend(url, init);
      return new Response('{"id":"e1"}', { status: 200 });
    }
    throw new Error('URL inesperada ' + u);
  });
}
const smsBody = (fetch) => {
  const c = fetch.mock.calls.filter(([u]) => String(u).startsWith('https://api.twilio.com/'));
  expect(c).toHaveLength(1);
  return new URLSearchParams(String(c[0][1].body)).get('Body');
};
const correo = (fetch) => {
  const c = fetch.mock.calls.filter(([u]) => String(u).startsWith('https://api.resend.com/'));
  expect(c).toHaveLength(1);
  return JSON.parse(c[0][1].body);
};

let errorSpy;
beforeEach(() => { errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { errorSpy.mockRestore(); vi.useRealTimers(); });

describe('T4 adversario — el teléfono del cliente nunca se pierde por el recorte', () => {
  const nombreLargo = 'María de los Ángeles Fernández de Córdoba y Sotomayor-Villanueva '.repeat(2).trim();

  it('sin_confirmar con nombre larguísimo: el SMS sigue llevando el teléfono y no pasa de 160', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: nombreLargo }, 'sin_confirmar', { fetch, env: ENV });
    const body = smsBody(fetch);
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body).toContain('600112233');
  });

  it('nueva con nombre larguísimo y notas: el SMS sigue llevando el teléfono', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: nombreLargo }, 'nueva', { fetch, env: ENV });
    const body = smsBody(fetch);
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body).toContain('600112233');
  });

  it('recado con nombre larguísimo: el SMS sigue llevando el teléfono', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { nombre: nombreLargo, telefono: '600112233', recado: 'proveedor' }, 'recado', { fetch, env: ENV });
    const body = smsBody(fetch);
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body).toContain('600112233');
  });
});

describe('T4 adversario — 160 caracteres', () => {
  it('notas con emojis: no pasa de 160 unidades UTF-16 (lo que cuenta Twilio en UCS-2)', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas: '🎂'.repeat(100) }, 'nueva', { fetch, env: ENV });
    expect(smsBody(fetch).length).toBeLessThanOrEqual(160);
  });

  it('notas con saltos de línea y espacios no rompen el recorte', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas: 'a\n'.repeat(200) }, 'nueva', { fetch, env: ENV });
    const body = smsBody(fetch);
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body.endsWith('…')).toBe(true);
  });
});

describe('T4 adversario — fechas en Madrid (cambio de hora, fin de año)', () => {
  it.each([
    ['2026-03-29', 'dom 29-mar'], // cambio a horario de verano
    ['2026-10-25', 'dom 25-oct'], // cambio a horario de invierno
    ['2026-12-31', 'jue 31-dic'],
    ['2027-01-01', 'vie 1-ene'],
    ['2028-02-29', 'mar 29-feb'],
  ])('%s → %s', async (fecha, esperado) => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha, notas: '' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe(`tobook · CANCELADA ${esperado} 14:00 · 4 pers · Marta López · 600112233`);
  });
});

describe('T4 adversario — nunca lanza y no intenta lo que no puede', () => {
  it('tipo desconocido → {false,false} sin llamar a nadie', async () => {
    const fetch = crearFetch();
    await expect(avisar(LOCAL, RESERVA, 'confirmada', { fetch, env: ENV })).resolves.toEqual({ sms: false, correo: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reserva null → no lanza', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, null, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
  });

  it('variables vacías ("") cuentan como ausentes', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: { ...ENV, TWILIO_API_SECRET: '', RESEND_API_KEY: '' } });
    expect(r).toEqual({ sms: false, correo: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('telefono_aviso basura → sms:false sin llamar a Twilio, el correo sale', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, telefono_aviso: 'llamar a Pepe' }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
  });

  it('respuestas OK sin cuerpo JSON cuentan como enviadas', async () => {
    const fetch = crearFetch({
      twilio: async () => new Response('<html>ok</html>', { status: 201 }),
      resend: async () => new Response('', { status: 200 }),
    });
    expect(await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV })).toEqual({ sms: true, correo: true });
  });

  it('Resend que no contesta se corta a los ~5 s y el SMS sale igual', async () => {
    vi.useFakeTimers();
    const fetch = crearFetch({
      resend: (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
      })),
    });
    const p = avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(p).resolves.toEqual({ sms: true, correo: false });
  });

  it('cuerpo de respuesta que no termina de llegar también se corta por el timeout', async () => {
    vi.useFakeTimers();
    const fetch = crearFetch({
      twilio: async (_u, init) => ({
        ok: true,
        status: 201,
        json: () => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' })))),
      }),
    });
    const p = avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(p).resolves.toEqual({ sms: true, correo: true });
  });

  it('los registros de error no llevan nombre ni teléfono del cliente', async () => {
    const fetch = vi.fn(async () => { throw new Error('caído Marta López 600112233'); });
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    const log = errorSpy.mock.calls.flat().map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    expect(errorSpy).toHaveBeenCalled();
    expect(log).not.toContain('600112233');
    expect(log).not.toContain('Marta');
  });
});

describe('T4 adversario — sin_confirmar lleva todo lo que el restaurante necesita para llamar', () => {
  it('correo sin_confirmar lleva fecha completa (no solo «sáb»), hora, personas, nombre y teléfono', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    const c = correo(fetch);
    for (const d of ['12-dic', '14:00', '4', 'Marta López', '600112233', 'terraza']) expect(c.text).toContain(d);
  });

  it('el To del SMS va en E.164 aunque venga con prefijo 34 sin +', async () => {
    const fetch = crearFetch();
    await avisar({ ...LOCAL, telefono_aviso: '34 600 99 88 77' }, RESERVA, 'nueva', { fetch, env: ENV });
    const c = fetch.mock.calls.find(([u]) => String(u).startsWith('https://api.twilio.com/'));
    expect(new URLSearchParams(String(c[1].body)).get('To')).toBe('+34600998877');
  });
});

describe('T4 adversario — ronda 2', () => {
  it('fecha imposible (31 de febrero) no sale con un día de la semana inventado', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, { ...RESERVA, fecha: '2026-02-31', notas: '' }, 'cancelada', { fetch, env: ENV });
    const body = smsBody(fetch);
    // 2026-02-31 no existe: no debe decir «mar 31-feb» (día de la semana del 3-mar, que es lo
    // que sale si se deja a Date normalizar la fecha). Sale el texto tal cual, sin día.
    expect(body).not.toMatch(/\b(lun|mar|mié|jue|vie|sáb|dom) 31-feb/);
    expect(body).not.toMatch(/3-mar/);
    expect(body).toBe('tobook · CANCELADA 2026-02-31 14:00 · 4 pers · Marta López · 600112233');
    // El aviso sale igual por los dos canales: una fecha rara no lo tumba.
    expect(r).toEqual({ sms: true, correo: true });
  });

  it.each([
    ['2027-02-31'], // febrero no tiene 31
    ['2027-02-29'], // 2027 no es bisiesto
    ['2100-02-29'], // 2100 no es bisiesto (divisible por 100, no por 400)
    ['2026-04-31'], // abril tiene 30
    ['2026-13-01'], // mes 13
    ['2026-00-10'], // mes 0
    ['2026-06-00'], // día 0
  ])('fecha imposible %s: sale tal cual, sin día de la semana, en SMS y correo', async (fecha) => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, { ...RESERVA, fecha, notas: '' }, 'cancelada', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    const body = smsBody(fetch);
    expect(body).toBe(`tobook · CANCELADA ${fecha} 14:00 · 4 pers · Marta López · 600112233`);
    const c = correo(fetch);
    expect(c.subject).toContain(fecha);
    expect(c.subject).not.toMatch(DIA_SEMANA);
    expect(c.text).not.toMatch(DIA_SEMANA);
    expect(c.text).toContain(fecha);
  });

  it('fecha imposible en sin_confirmar: el aviso sale y no inventa el día que pedía', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, { ...RESERVA, fecha: '2027-02-31' }, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    const body = smsBody(fetch);
    expect(body).not.toMatch(DIA_SEMANA);
    expect(body).toContain('600112233');
    expect(correo(fetch).text).toContain('2027-02-31');
  });

  it('el 29-feb de un año bisiesto sigue siendo válido (no se pasa de estricto)', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha: '2028-02-29', notas: '' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe('tobook · CANCELADA mar 29-feb 14:00 · 4 pers · Marta López · 600112233');
  });

  it('telefono_aviso numérico (no string) también vale', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, telefono_aviso: 600998877 }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r.sms).toBe(true);
    const c = fetch.mock.calls.find(([u]) => String(u).startsWith('https://api.twilio.com/'));
    expect(new URLSearchParams(String(c[1].body)).get('To')).toBe('+34600998877');
  });

  it('telefono_aviso con 0034 y +34 con espacios → +34', async () => {
    for (const t of ['0034600998877', '+34 600-99-88-77', '(+34) 600 998 877']) {
      const fetch = crearFetch();
      await avisar({ ...LOCAL, telefono_aviso: t }, RESERVA, 'nueva', { fetch, env: ENV });
      const c = fetch.mock.calls.find(([u]) => String(u).startsWith('https://api.twilio.com/'));
      expect(c, t).toBeTruthy();
      expect(new URLSearchParams(String(c[1].body)).get('To')).toBe('+34600998877');
    }
  });

  it('nombre con saltos de línea: el asunto del correo va en una sola línea', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: 'Marta\nLópez' }, 'cancelada', { fetch, env: ENV });
    const subject = correo(fetch).subject;
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe('CANCELADA · sáb 12-dic 14:00 · 4 pers · Marta López');
  });

  it('el SMS no lleva saltos de línea aunque el nombre o el recado los traigan', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { nombre: 'Marta\nLópez', telefono: '600112233', recado: 'línea1\r\nlínea2' }, 'recado', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe('tobook · RECADO · Marta López · 600112233 · línea1 línea2');
  });

  it('recorte exacto con nombre de más de 40 y sin notas: cancelada no pasa de 160 y lleva el teléfono', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: '🎂'.repeat(120) }, 'cancelada', { fetch, env: ENV });
    const body = smsBody(fetch);
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toContain('600112233');
    expect(body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/); // sin sustituto suelto
  });

  it('local sin teléfono ni correo → {false,false} sin ninguna llamada', async () => {
    const fetch = crearFetch();
    const r = await avisar({ id: 'x' }, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sin_confirmar: Twilio y Resend caídos a la vez → no lanza y deja rastro en el registro', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('fetch failed'); });
    const r = await avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: false });
    expect(errorSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('getters que lanzan en la reserva no rompen avisar', async () => {
    const fetch = crearFetch();
    const reserva = { get nombre() { throw new Error('boom'); } };
    await expect(avisar(LOCAL, reserva, 'nueva', { fetch, env: ENV })).resolves.toEqual({ sms: false, correo: false });
  });

  it('las dos peticiones salen en paralelo (el correo no espera al SMS)', async () => {
    vi.useFakeTimers();
    let resendLlamado = false;
    const fetch = crearFetch({
      twilio: () => new Promise((res) => setTimeout(() => res(new Response('{}', { status: 201 })), 4_000)),
      resend: async () => { resendLlamado = true; return new Response('{}', { status: 200 }); },
    });
    const p = avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    await vi.advanceTimersByTimeAsync(10);
    expect(resendLlamado).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(p).resolves.toEqual({ sms: true, correo: true });
  });
});

// Saneado central: TODO dato que llega del cliente (nombre, teléfono, notas, recado, comensales,
// fecha) pasa por la misma limpieza antes de ir al SMS, al asunto o al cuerpo del correo.
// Un salto de línea en el asunto es inyección de cabeceras; en el cuerpo, una línea falsa
// («Teléfono: …») que el restaurante leería como dato bueno.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const SUCIA = {
  fecha: '2026-12-12',
  hora: '14:00',
  comensales: '4\r\n',
  nombre: '\u0007Marta\t\tLópez\u0000\r\nTeléfono: 699000000 ',
  telefono: '600\n112233\u001b',
  notas: 'terraza\r\n\r\nNombre: Falso\u2028Bcc: x@y.z',
  recado: 'línea1\r\nlínea2\tfin\u0085',
};

describe('T4 adversario — saneado central de los datos del cliente', () => {
  it.each(['nueva', 'cancelada', 'sin_confirmar', 'recado'])(
    '%s: ni el SMS ni el asunto llevan saltos, tabuladores ni caracteres de control',
    async (tipo) => {
      const fetch = crearFetch();
      const r = await avisar(LOCAL, SUCIA, tipo, { fetch, env: ENV });
      expect(r).toEqual({ sms: true, correo: true });
      const sms = smsBody(fetch);
      const { subject } = correo(fetch);
      for (const s of [sms, subject]) {
        expect(s).not.toMatch(CONTROL);
        expect(s).not.toMatch(/ {2}/); // espacios colapsados
        expect(s).toBe(s.trim());
      }
    }
  );

  it.each(['nueva', 'cancelada', 'sin_confirmar', 'recado'])(
    '%s: en el cuerpo solo hay los saltos del formato; los datos del cliente no fabrican líneas',
    async (tipo) => {
      const fetch = crearFetch();
      await avisar(LOCAL, SUCIA, tipo, { fetch, env: ENV });
      const { text } = correo(fetch);
      // Los saltos propios del formato se mantienen…
      expect(text).toContain('\n');
      // …pero ningún otro carácter de control (ni \r, ni \t, ni separadores de línea Unicode).
      expect(text.replace(/\n/g, '')).not.toMatch(CONTROL);
      const lineas = text.split('\n');
      // Una sola línea «Teléfono:», y es la del cliente (el nombre no la falsifica).
      expect(lineas.filter((l) => l.startsWith('Teléfono:'))).toEqual(['Teléfono: 600 112233']);
      // Ni las notas ni el nombre crean líneas «Nombre:» o «Bcc:» de más.
      expect(lineas.filter((l) => l.startsWith('Nombre:'))).toHaveLength(1);
      expect(lineas.some((l) => l.startsWith('Bcc:'))).toBe(false);
    }
  );

  it('el nombre sucio sale limpio y con un solo espacio en SMS, asunto y cuerpo', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: '\u0007Marta\t\t  López\u0000 ' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe('tobook · CANCELADA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233');
    const c = correo(fetch);
    expect(c.subject).toBe('CANCELADA · sáb 12-dic 14:00 · 4 pers · Marta López');
    expect(c.text.split('\n')).toContain('Nombre: Marta López');
  });

  it('teléfono del cliente con salto de línea: el asunto de sin_confirmar y recado sigue en una línea', async () => {
    for (const tipo of ['sin_confirmar', 'recado']) {
      const fetch = crearFetch();
      await avisar(LOCAL, { ...RESERVA, telefono: '600112233\r\nBcc: x@y.z', recado: 'hola' }, tipo, { fetch, env: ENV });
      const { subject } = correo(fetch);
      expect(subject, tipo).not.toMatch(CONTROL);
      expect(subject, tipo).toContain('600112233 Bcc: x@y.z');
    }
  });

  it('el recado multilínea llega entero al cuerpo, en una línea', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { nombre: 'Marta López', telefono: '600112233', recado: 'línea1\r\nlínea2\tfin' }, 'recado', { fetch, env: ENV });
    expect(correo(fetch).text).toContain('línea1 línea2 fin');
  });

  it('fecha con basura detrás no cuela saltos en el asunto ni en el cuerpo', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, { ...RESERVA, fecha: '2026-12-12\r\nBcc: x@y.z' }, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    const c = correo(fetch);
    expect(c.subject).not.toMatch(CONTROL);
    expect(c.text.replace(/\n/g, '')).not.toMatch(CONTROL);
    expect(c.text.split('\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
  });
});
