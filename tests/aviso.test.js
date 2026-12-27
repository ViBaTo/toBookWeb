// Tarea 4 — aviso al restaurante (SMS por Twilio + correo por Resend).
//
// Contrato que fijan estas pruebas:
//   avisar(local, reserva, tipo, deps?) -> Promise<{ sms: boolean, correo: boolean }>
//   tipo: 'nueva' | 'cancelada' | 'sin_confirmar' | 'recado'
//   local:   { nombre, telefono_aviso?, email_aviso? }
//   reserva: { fecha: 'YYYY-MM-DD', hora: 'HH:MM' | 'HH:MM:SS', comensales, nombre, telefono, notas?, recado? }
//   deps:    { fetch, env }  (en producción: fetch global y process.env)
//
// NUNCA lanza. Cada canal va en su try/catch con su propio timeout (~5 s) hecho con
// AbortController + setTimeout (no AbortSignal.timeout: la prueba de timeout usa
// temporizadores simulados de vitest).
//
// Codificación SMS (ver comentario que debe llevar servidor/lib/aviso.js): los textos del
// plan llevan '·', 'á', 'ó'..., que no son GSM-7, así que el SMS viaja en UCS-2
// (70 caracteres por segmento, 67 si se concatena). Se mantienen los textos EXACTOS del plan
// y el tope de 160 caracteres (contados como caracteres de JS, no bytes): eso son hasta
// 3 segmentos UCS-2. Lo que se recorta para no pasar de 160 son las notas / el recado.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { avisar } from '../servidor/lib/aviso.js';

const TWILIO_URL = 'https://api.twilio.com/2010-04-01/Accounts/AC_TEST/Messages.json';
const RESEND_URL = 'https://api.resend.com/emails';

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC_TEST',
  TWILIO_API_KEY: 'SK_TEST',
  TWILIO_API_SECRET: 'secreto-twilio-no-loguear',
  TWILIO_SMS_FROM: 'tobook',
  RESEND_API_KEY: 're_secreto_no_loguear',
  AVISO_EMAIL_FROM: 'tobook <reservas@tobook.ai>',
};

const LOCAL = {
  id: 'local-1',
  nombre: 'La Demo',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
};

// Sábado 12-dic-2026, 14:00, 4 personas.
const RESERVA = {
  id: 'res-1',
  fecha: '2026-12-12',
  hora: '14:00',
  comensales: 4,
  nombre: 'Marta López',
  telefono: '600112233',
  notas: 'terraza',
};

const SMS_NUEVA =
  'tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233 · Notas: terraza';
const SMS_CANCELADA = 'tobook · CANCELADA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233';
const SMS_SIN_CONFIRMAR =
  'tobook · LLAMAR A CLIENTE (sin confirmar) · Marta López · 600112233 · Pide: sáb 14:00, 4 pers';

const len = (s) => Array.from(s).length;

// fetch simulado: Twilio responde 201, Resend 200, salvo que se indique otra cosa.
function crearFetch({ twilio, resend } = {}) {
  return vi.fn(async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.twilio.com/')) {
      if (twilio) return twilio(url, init);
      return new Response(JSON.stringify({ sid: 'SM123', status: 'queued' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.startsWith(RESEND_URL)) {
      if (resend) return resend(url, init);
      return new Response(JSON.stringify({ id: 'email-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`URL inesperada en la prueba: ${u}`);
  });
}

function llamadasA(fetch, prefijo) {
  return fetch.mock.calls.filter(([url]) => String(url).startsWith(prefijo));
}

function cabecera(init, nombre) {
  const h = new Headers(init?.headers || {});
  return h.get(nombre);
}

function smsEnviado(fetch) {
  const llamadas = llamadasA(fetch, 'https://api.twilio.com/');
  expect(llamadas).toHaveLength(1);
  const [, init] = llamadas[0];
  return new URLSearchParams(String(init.body));
}

function correoEnviado(fetch) {
  const llamadas = llamadasA(fetch, RESEND_URL);
  expect(llamadas).toHaveLength(1);
  const [, init] = llamadas[0];
  return JSON.parse(init.body);
}

let errorSpy;
beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
  vi.useRealTimers();
});

describe('avisar — textos exactos del SMS', () => {
  it('nueva con notas', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    expect(smsEnviado(fetch).get('Body')).toBe(SMS_NUEVA);
  });

  it('nueva sin notas no lleva « · Notas: …»', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas: '' }, 'nueva', { fetch, env: ENV });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233'
    );
  });

  it('nueva con notas null tampoco lleva « · Notas: …»', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas: null }, 'nueva', { fetch, env: ENV });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233'
    );
  });

  it('cancelada (sin notas aunque la reserva las tenga)', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, RESERVA, 'cancelada', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    expect(smsEnviado(fetch).get('Body')).toBe(SMS_CANCELADA);
  });

  it('sin_confirmar', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    expect(smsEnviado(fetch).get('Body')).toBe(SMS_SIN_CONFIRMAR);
  });

  it('recado', async () => {
    const fetch = crearFetch();
    const recado = { nombre: 'Marta López', telefono: '600112233', recado: 'Soy de Pescados Paco, llamo por el pedido del lunes' };
    const r = await avisar(LOCAL, recado, 'recado', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · RECADO · Marta López · 600112233 · Soy de Pescados Paco, llamo por el pedido del lunes'
    );
  });

  it('la hora de Postgres (HH:MM:SS) sale como HH:MM', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, hora: '14:00:00' }, 'cancelada', { fetch, env: ENV });
    expect(smsEnviado(fetch).get('Body')).toBe(SMS_CANCELADA);
  });

  it('fecha corta en español para otros días (Europe/Madrid)', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha: '2026-12-16', hora: '21:30', comensales: 2 }, 'cancelada', {
      fetch,
      env: ENV,
    });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · CANCELADA mié 16-dic 21:30 · 2 pers · Marta López · 600112233'
    );
  });
});

describe('avisar — fechas que no existen y datos sucios del cliente', () => {
  // Una fecha imposible (2027-02-31) no se normaliza (Date la convierte en 3-mar) ni se le
  // inventa día de la semana: sale el texto tal cual y el aviso sale igual.
  it('nueva con fecha imposible: SMS y asunto llevan la fecha tal cual, sin día de la semana', async () => {
    const fetch = crearFetch();
    const r = await avisar(LOCAL, { ...RESERVA, fecha: '2027-02-31' }, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · RESERVA 2027-02-31 14:00 · 4 pers · Marta López · 600112233 · Notas: terraza'
    );
    expect(correoEnviado(fetch).subject).toBe('Nueva reserva · 2027-02-31 14:00 · 4 pers');
  });

  // Saneado central: un único sitio limpia los datos del cliente (quita \r \n \t y control,
  // colapsa espacios) para SMS, asunto y cuerpo. El formato del cuerpo conserva sus saltos.
  it('nueva con nombre y notas multilínea: SMS y asunto en una línea, el cuerpo con sus saltos de formato', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: 'Marta\r\n  López', notas: 'terraza\n\tcarrito' }, 'nueva', {
      fetch,
      env: ENV,
    });
    expect(smsEnviado(fetch).get('Body')).toBe(
      'tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233 · Notas: terraza carrito'
    );
    const { text } = correoEnviado(fetch);
    const lineas = text.split('\n');
    expect(lineas).toContain('Nombre: Marta López');
    expect(lineas).toContain('Notas: terraza carrito');
    expect(text).not.toMatch(/[\r\t]/);
  });
});

describe('avisar — tope de 160 caracteres', () => {
  const PREFIJO_NUEVA = 'tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233 · Notas: ';

  it('notas que caben justas (160) no se recortan', async () => {
    const notas = 'x'.repeat(160 - len(PREFIJO_NUEVA));
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas }, 'nueva', { fetch, env: ENV });
    const body = smsEnviado(fetch).get('Body');
    expect(body).toBe(PREFIJO_NUEVA + notas);
    expect(len(body)).toBe(160);
  });

  it('notas largas se recortan con «…» y el SMS no pasa de 160', async () => {
    const notas = 'cumpleaños, trona, mesa junto a la ventana, alergia al marisco, '.repeat(5);
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas }, 'nueva', { fetch, env: ENV });
    const body = smsEnviado(fetch).get('Body');
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body.startsWith(PREFIJO_NUEVA)).toBe(true);
    expect(body.endsWith('…')).toBe(true);
    // Lo que queda de las notas es el principio de las notas originales.
    const resto = body.slice(PREFIJO_NUEVA.length, -1);
    expect(resto.length).toBeGreaterThan(0);
    expect(notas.startsWith(resto)).toBe(true);
  });

  it('un carácter de más ya se recorta (160 exactos, terminando en «…»)', async () => {
    const notas = 'x'.repeat(160 - len(PREFIJO_NUEVA) + 1);
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas }, 'nueva', { fetch, env: ENV });
    const body = smsEnviado(fetch).get('Body');
    expect(len(body)).toBe(160);
    expect(body.endsWith('…')).toBe(true);
  });

  it('recado largo se recorta con «…» y no pasa de 160', async () => {
    const texto = 'Llamo de la gestoría para hablar de las facturas del trimestre y del IVA, '.repeat(4);
    const fetch = crearFetch();
    await avisar(LOCAL, { nombre: 'Marta López', telefono: '600112233', recado: texto }, 'recado', {
      fetch,
      env: ENV,
    });
    const body = smsEnviado(fetch).get('Body');
    const prefijo = 'tobook · RECADO · Marta López · 600112233 · ';
    expect(len(body)).toBeLessThanOrEqual(160);
    expect(body.startsWith(prefijo)).toBe(true);
    expect(body.endsWith('…')).toBe(true);
  });

  it('el correo lleva las notas COMPLETAS aunque el SMS las recorte', async () => {
    const notas = 'cumpleaños, trona, mesa junto a la ventana, alergia al marisco, '.repeat(5).trim();
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas }, 'nueva', { fetch, env: ENV });
    expect(correoEnviado(fetch).text).toContain(notas);
  });
});

describe('avisar — petición a Twilio', () => {
  it('URL, método, Basic auth con API key, form-urlencoded, From y To', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    const [[url, init]] = llamadasA(fetch, 'https://api.twilio.com/');
    expect(String(url)).toBe(TWILIO_URL);
    expect(init.method).toBe('POST');
    const esperado = 'Basic ' + Buffer.from('SK_TEST:secreto-twilio-no-loguear').toString('base64');
    expect(cabecera(init, 'Authorization')).toBe(esperado);
    expect(cabecera(init, 'Content-Type')).toMatch(/^application\/x-www-form-urlencoded/);
    const p = new URLSearchParams(String(init.body));
    expect(p.get('From')).toBe('tobook');
    expect(p.get('To')).toBe('+34600998877');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['600998877', '+34600998877'],
    ['600 99 88 77', '+34600998877'],
    ['0034600998877', '+34600998877'],
    ['+34 600 99 88 77', '+34600998877'],
    ['+34600998877', '+34600998877'],
  ])('teléfono de aviso %s → To %s (E.164)', async (entrada, salida) => {
    const fetch = crearFetch();
    await avisar({ ...LOCAL, telefono_aviso: entrada }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(smsEnviado(fetch).get('To')).toBe(salida);
  });

  it('sin telefono_aviso → solo correo, sin llamar a Twilio', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, telefono_aviso: null }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
    expect(llamadasA(fetch, 'https://api.twilio.com/')).toHaveLength(0);
    expect(llamadasA(fetch, RESEND_URL)).toHaveLength(1);
  });

  it.each(['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'TWILIO_API_SECRET', 'TWILIO_SMS_FROM'])(
    'falta %s → sms:false sin intentarlo, el correo sale',
    async (variable) => {
      const fetch = crearFetch();
      const env = { ...ENV };
      delete env[variable];
      const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env });
      expect(r).toEqual({ sms: false, correo: true });
      expect(llamadasA(fetch, 'https://api.twilio.com/')).toHaveLength(0);
    }
  );
});

describe('avisar — petición a Resend', () => {
  it('URL, método, Bearer, JSON, from, to', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    const [[url, init]] = llamadasA(fetch, RESEND_URL);
    expect(String(url)).toBe(RESEND_URL);
    expect(init.method).toBe('POST');
    expect(cabecera(init, 'Authorization')).toBe('Bearer re_secreto_no_loguear');
    expect(cabecera(init, 'Content-Type')).toMatch(/^application\/json/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body);
    expect(body.from).toBe('tobook <reservas@tobook.ai>');
    expect([].concat(body.to)).toEqual(['dueno@lademo.es']);
  });

  it('sin AVISO_EMAIL_FROM usa «tobook <reservas@tobook.ai>»', async () => {
    const fetch = crearFetch();
    const env = { ...ENV };
    delete env.AVISO_EMAIL_FROM;
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env });
    expect(correoEnviado(fetch).from).toBe('tobook <reservas@tobook.ai>');
  });

  it('nueva: asunto y cuerpo con todos los datos', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    const body = correoEnviado(fetch);
    expect(body.subject).toBe('Nueva reserva · sáb 12-dic 14:00 · 4 pers');
    for (const dato of ['Marta López', '600112233', '12-dic', '14:00', '4', 'terraza']) {
      expect(body.text).toContain(dato);
    }
  });

  it('cancelada: asunto empieza por CANCELADA y lleva fecha y hora', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'cancelada', { fetch, env: ENV });
    const body = correoEnviado(fetch);
    expect(body.subject.startsWith('CANCELADA')).toBe(true);
    expect(body.subject).toContain('sáb 12-dic 14:00');
    expect(body.text).toContain('Marta López');
    expect(body.text).toContain('600112233');
  });

  it('sin_confirmar: asunto empieza por LLAMAR A CLIENTE y el cuerpo lleva nombre, teléfono y lo que pedía', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV });
    const body = correoEnviado(fetch);
    expect(body.subject.startsWith('LLAMAR A CLIENTE')).toBe(true);
    for (const dato of ['Marta López', '600112233', '14:00', '4']) {
      expect(body.text).toContain(dato);
    }
  });

  it('recado: asunto empieza por Recado y el cuerpo lleva el texto completo', async () => {
    const fetch = crearFetch();
    const texto = 'Soy de Pescados Paco, llamo por el pedido del lunes';
    await avisar(LOCAL, { nombre: 'Marta López', telefono: '600112233', recado: texto }, 'recado', {
      fetch,
      env: ENV,
    });
    const body = correoEnviado(fetch);
    expect(body.subject.startsWith('Recado')).toBe(true);
    expect(body.text).toContain(texto);
    expect(body.text).toContain('Marta López');
    expect(body.text).toContain('600112233');
  });

  it('sin email_aviso → solo SMS, sin llamar a Resend', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, email_aviso: '' }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: false });
    expect(llamadasA(fetch, RESEND_URL)).toHaveLength(0);
  });

  it('sin RESEND_API_KEY → correo:false sin intentarlo', async () => {
    const fetch = crearFetch();
    const env = { ...ENV };
    delete env.RESEND_API_KEY;
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env });
    expect(r).toEqual({ sms: true, correo: false });
    expect(llamadasA(fetch, RESEND_URL)).toHaveLength(0);
  });
});

describe('avisar — fallos: un canal no tumba al otro y nunca lanza', () => {
  it('Twilio rechaza (red caída) → el correo sale igual: {sms:false, correo:true}', async () => {
    const fetch = crearFetch({
      twilio: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
    expect(llamadasA(fetch, RESEND_URL)).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('Twilio responde 500 → {sms:false, correo:true}', async () => {
    const fetch = crearFetch({
      twilio: async () => new Response('{"code":20500,"message":"Internal"}', { status: 500 }),
    });
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
  });

  it('Twilio responde 400 (p. ej. 21614, fijo) → sms:false', async () => {
    const fetch = crearFetch({
      twilio: async () =>
        new Response('{"code":21614,"message":"not a valid mobile number","status":400}', { status: 400 }),
    });
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
  });

  it('Resend responde 403 → {sms:true, correo:false}', async () => {
    const fetch = crearFetch({
      resend: async () => new Response('{"name":"validation_error","statusCode":403}', { status: 403 }),
    });
    const r = await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: false });
  });

  it('fallan los dos → {sms:false, correo:false} sin lanzar', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('todo caído');
    });
    await expect(avisar(LOCAL, RESERVA, 'sin_confirmar', { fetch, env: ENV })).resolves.toEqual({
      sms: false,
      correo: false,
    });
  });

  it('fetch que lanza de forma síncrona tampoco rompe', async () => {
    const fetch = vi.fn(() => {
      throw new Error('síncrono');
    });
    await expect(avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV })).resolves.toEqual({
      sms: false,
      correo: false,
    });
  });

  it('local null → {sms:false, correo:false} sin lanzar y sin llamadas', async () => {
    const fetch = crearFetch();
    await expect(avisar(null, RESERVA, 'nueva', { fetch, env: ENV })).resolves.toEqual({
      sms: false,
      correo: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sin_confirmar sin fecha (no se entendió) no lanza y avisa con nombre y teléfono', async () => {
    const fetch = crearFetch();
    const r = await avisar(
      LOCAL,
      { nombre: 'Marta López', telefono: '600112233', hora: '14:00', comensales: 4, fecha: null },
      'sin_confirmar',
      { fetch, env: ENV }
    );
    expect(r).toEqual({ sms: true, correo: true });
    const body = smsEnviado(fetch).get('Body');
    expect(body.startsWith('tobook · LLAMAR A CLIENTE (sin confirmar) · Marta López · 600112233')).toBe(true);
    expect(len(body)).toBeLessThanOrEqual(160);
  });

  it('Twilio que no contesta se corta a los ~5 s y el correo sale igual', async () => {
    vi.useFakeTimers();
    const fetch = crearFetch({
      twilio: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          });
        }),
    });
    const promesa = avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    await vi.advanceTimersByTimeAsync(11_000);
    await expect(promesa).resolves.toEqual({ sms: false, correo: true });
  });

  it('los registros de error no llevan claves', async () => {
    const fetch = vi.fn(async () => new Response('{"message":"boom"}', { status: 500 }));
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: ENV });
    expect(errorSpy).toHaveBeenCalled();
    const registrado = errorSpy.mock.calls.flat().map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ');
    expect(registrado).not.toContain('secreto-twilio-no-loguear');
    expect(registrado).not.toContain('re_secreto_no_loguear');
    expect(registrado).not.toContain(Buffer.from('SK_TEST:secreto-twilio-no-loguear').toString('base64'));
  });
});

describe('avisar — arreglos de la revisión adversaria de T4', () => {
  const nombreLargo = 'María de los Ángeles Fernández de Córdoba y Sotomayor-Villanueva '.repeat(2).trim();

  it.each(['nueva', 'cancelada', 'sin_confirmar', 'recado'])(
    '%s con nombre larguísimo: se recorta el nombre, nunca el teléfono',
    async (tipo) => {
      const fetch = crearFetch();
      await avisar(LOCAL, { ...RESERVA, nombre: nombreLargo, recado: 'llamar mañana' }, tipo, { fetch, env: ENV });
      const body = smsEnviado(fetch).get('Body');
      expect(body.length).toBeLessThanOrEqual(160);
      expect(body).toContain(' · 600112233');
      expect(body).toContain('María de los Ángeles');
    }
  );

  it('sin_confirmar con nombre larguísimo conserva también lo que pedía', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: nombreLargo }, 'sin_confirmar', { fetch, env: ENV });
    expect(smsEnviado(fetch).get('Body').endsWith(' · 600112233 · Pide: sáb 14:00, 4 pers')).toBe(true);
  });

  it('notas con emojis: no pasa de 160 unidades UTF-16 y no parte un emoji', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, notas: '🎂'.repeat(100) }, 'nueva', { fetch, env: ENV });
    const body = smsEnviado(fetch).get('Body');
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(body.endsWith('🎂…')).toBe(true);
  });

  it('teléfono de aviso fijo español → sms:false sin llamar a Twilio, queda registrado y el correo sale', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, telefono_aviso: '961234567' }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: false, correo: true });
    expect(llamadasA(fetch, 'https://api.twilio.com/')).toHaveLength(0);
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('telefono_aviso_fijo');
  });

  it('móvil 7xx y número extranjero en E.164 sí valen', async () => {
    for (const [entrada, salida] of [['712345678', '+34712345678'], ['+33612345678', '+33612345678']]) {
      const fetch = crearFetch();
      await avisar({ ...LOCAL, telefono_aviso: entrada }, RESERVA, 'nueva', { fetch, env: ENV });
      expect(smsEnviado(fetch).get('To')).toBe(salida);
    }
  });

  it('TWILIO_SMS_FROM con un Messaging Service (MG…) va como MessagingServiceSid, sin From', async () => {
    const mg = 'MG' + 'a'.repeat(32);
    const fetch = crearFetch();
    await avisar(LOCAL, RESERVA, 'nueva', { fetch, env: { ...ENV, TWILIO_SMS_FROM: mg } });
    const p = smsEnviado(fetch);
    expect(p.get('MessagingServiceSid')).toBe(mg);
    expect(p.get('From')).toBeNull();
  });

  it('email_aviso con dos correos → dos destinatarios', async () => {
    const fetch = crearFetch();
    await avisar({ ...LOCAL, email_aviso: 'a@x.es, b@x.es; ' }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(correoEnviado(fetch).to).toEqual(['a@x.es', 'b@x.es']);
  });

  it('email_aviso mal escrito → correo:false sin llamar a Resend, queda registrado', async () => {
    const fetch = crearFetch();
    const r = await avisar({ ...LOCAL, email_aviso: 'dueño arroba gmail' }, RESERVA, 'nueva', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: false });
    expect(llamadasA(fetch, 'https://api.resend.com/')).toHaveLength(0);
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('email_aviso_invalido');
  });
});

describe('sin_confirmar dudosa (la base pudo guardar antes de que cortáramos)', () => {
  it('SMS y correo lo dicen; el SMS no pasa de 160', async () => {
    const llamadas = [];
    const fetch = vi.fn(async (url, init) => {
      llamadas.push({ url, body: init.body });
      return new Response('{}', { status: 200 });
    });
    const r = await avisar(LOCAL, { ...RESERVA, dudosa: true }, 'sin_confirmar', { fetch, env: ENV });
    expect(r).toEqual({ sms: true, correo: true });
    const sms = new URLSearchParams(llamadas.find((l) => l.url === TWILIO_URL).body).get('Body');
    expect(sms).toContain('mirar si quedó guardada');
    expect(sms).toContain('600112233');
    expect(sms.length).toBeLessThanOrEqual(160);
    const correo = JSON.parse(llamadas.find((l) => l.url === RESEND_URL).body);
    expect(correo.text).toMatch(/PUEDE HABER QUEDADO GUARDADA/);
  });
});
