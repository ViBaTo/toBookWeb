// Revisión adversaria R1 del frente «avisos» (servidor/lib/aviso.js): fechas imposibles y
// saneado central de los datos del cliente. Si una prueba falla, es un problema real: no se borra.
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
const TIPOS = ['nueva', 'cancelada', 'sin_confirmar', 'recado'];
const DIA_SEMANA = /(?<!\p{L})(lun|mar|mié|jue|vie|sáb|dom)(?!\p{L})/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function crearFetch() {
  return vi.fn(async (url) => {
    const u = String(url);
    if (u.startsWith('https://api.twilio.com/')) return new Response('{"sid":"SM1"}', { status: 201 });
    if (u.startsWith('https://api.resend.com/emails')) return new Response('{"id":"e1"}', { status: 200 });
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
afterEach(() => { errorSpy.mockRestore(); });

describe('R1 avisos — fechas imposibles en todos los tipos', () => {
  const IMPOSIBLES = ['2027-02-31', '2027-02-29', '1900-02-29', '2026-09-31', '2026-12-32', '2026-99-99', '0000-00-00'];

  it.each(TIPOS.flatMap((t) => IMPOSIBLES.map((f) => [t, f])))(
    '%s con %s: sale por los dos canales, sin día de la semana y sin normalizar',
    async (tipo, fecha) => {
      const fetch = crearFetch();
      const r = await avisar(LOCAL, { ...RESERVA, fecha, notas: '', recado: 'hola' }, tipo, { fetch, env: ENV });
      expect(r).toEqual({ sms: true, correo: true });
      const sms = smsBody(fetch);
      const c = correo(fetch);
      for (const s of [sms, c.subject, c.text]) {
        expect(s).not.toMatch(DIA_SEMANA);
        // Date normalizaría a otro mes/día: no puede aparecer ninguna fecha «d-mes» fabricada.
        expect(s).not.toMatch(/\b\d{1,2}-(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\b/);
      }
      if (tipo !== 'recado') {
        expect(sms).toContain(fecha);
        expect(c.text).toContain(fecha);
      }
      expect(sms).toContain('600112233');
    }
  );

  it('fecha imposible con hora pegada (2027-02-31T14:00) tampoco inventa el día', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha: '2027-02-31T14:00:00', notas: '' }, 'cancelada', { fetch, env: ENV });
    const sms = smsBody(fetch);
    expect(sms).not.toMatch(DIA_SEMANA);
    expect(sms).toContain('2027-02-31');
  });

  it.each([
    ['2024-02-29', 'jue 29-feb'],
    ['2000-02-29', 'mar 29-feb'], // 2000 sí es bisiesto (divisible por 400)
    ['2026-04-30', 'jue 30-abr'],
    ['2026-01-31', 'sáb 31-ene'],
  ])('fecha válida al borde %s → %s (no se pasa de estricto)', async (fecha, esperado) => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha, notas: '' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe(`tobook · CANCELADA ${esperado} 14:00 · 4 pers · Marta López · 600112233`);
  });

  it.each([[undefined], [null], [''], [20261212], [{}], [[]], ['mañana'], ['   ']])(
    'fecha rara (%j) no lanza y el aviso sale con el teléfono',
    async (fecha) => {
      const fetch = crearFetch();
      const r = await avisar(LOCAL, { ...RESERVA, fecha }, 'sin_confirmar', { fetch, env: ENV });
      expect(r).toEqual({ sms: true, correo: true });
      const sms = smsBody(fetch);
      expect(sms).not.toMatch(DIA_SEMANA);
      expect(sms).toContain('600112233');
      expect(sms.length).toBeLessThanOrEqual(160);
    }
  );

  it('fecha larguísima sin forma de fecha no desplaza al teléfono ni pasa de 160', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, fecha: 'x'.repeat(500), notas: 'n'.repeat(300) }, 'nueva', { fetch, env: ENV });
    const sms = smsBody(fetch);
    expect(sms.length).toBeLessThanOrEqual(160);
    expect(sms).toContain('600112233');
  });
});

describe('R1 avisos — saneado central, carácter a carácter', () => {
  // Todos los C0, DEL, todos los C1 y los separadores de línea Unicode.
  const MALOS = [];
  for (let c = 0; c <= 0x1f; c++) MALOS.push(c);
  for (let c = 0x7f; c <= 0x9f; c++) MALOS.push(c);
  MALOS.push(0x2028, 0x2029);
  const hex = (c) => 'U+' + c.toString(16).padStart(4, '0');

  it.each(TIPOS.flatMap((t) => MALOS.map((c) => [t, hex(c), c])))(
    '%s: %s en nombre/teléfono/notas/recado no llega ni al SMS ni al asunto, y el cuerpo solo lleva \\n del formato',
    async (tipo, _h, c) => {
      const ch = String.fromCharCode(c);
      const fetch = crearFetch();
      const r = await avisar(
        { ...LOCAL, nombre: `La${ch}Demo` },
        {
          ...RESERVA,
          nombre: `Marta${ch}López`,
          telefono: `600${ch}112233`,
          notas: `te${ch}rraza`,
          recado: `ho${ch}la`,
          comensales: `4${ch}`,
          hora: `14:00${ch}`,
        },
        tipo,
        { fetch, env: ENV }
      );
      expect(r).toEqual({ sms: true, correo: true });
      const sms = smsBody(fetch);
      const c2 = correo(fetch);
      for (const s of [sms, c2.subject]) {
        expect(s).not.toMatch(CONTROL);
        expect(s).not.toMatch(/ {2}/);
      }
      expect(c2.text.replace(/\n/g, '')).not.toMatch(CONTROL);
      // El dato del cliente queda separado por UN espacio, no pegado ni partido en líneas.
      expect(sms).toContain('Marta López');
      expect(c2.text.split('\n').filter((l) => l.startsWith('Nombre:'))).toEqual(['Nombre: Marta López']);
      expect(c2.text.split('\n').filter((l) => l.startsWith('Teléfono:'))).toEqual(['Teléfono: 600 112233']);
    }
  );

  it('el cuerpo con datos sucios tiene EXACTAMENTE las mismas líneas que con datos limpios', async () => {
    for (const tipo of TIPOS) {
      const limpio = crearFetch();
      const sucio = crearFetch();
      await avisar(LOCAL, { ...RESERVA, nombre: 'Marta López', notas: 'terraza fondo', recado: 'hola que tal' }, tipo, { fetch: limpio, env: ENV });
      await avisar(
        LOCAL,
        { ...RESERVA, nombre: 'Marta\r\n\r\nLópez', notas: 'terraza\nfondo', recado: 'hola\u2028que\u2029tal' },
        tipo,
        { fetch: sucio, env: ENV }
      );
      expect(correo(sucio).text, tipo).toBe(correo(limpio).text);
      expect(correo(sucio).subject, tipo).toBe(correo(limpio).subject);
      expect(smsBody(sucio), tipo).toBe(smsBody(limpio));
    }
  });

  it('el nombre del local con saltos no parte el pie del correo', async () => {
    const fetch = crearFetch();
    await avisar({ ...LOCAL, nombre: 'La\r\nDemo\nBcc: x@y.z' }, RESERVA, 'nueva', { fetch, env: ENV });
    const lineas = correo(fetch).text.split('\n');
    expect(lineas[lineas.length - 1]).toBe('— tobook · La Demo Bcc: x@y.z');
    expect(lineas.some((l) => l.startsWith('Bcc:'))).toBe(false);
  });

  it('espacios Unicode (NBSP, U+3000, BOM) se colapsan a uno en SMS y asunto', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: '﻿Marta  　López ' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe('tobook · CANCELADA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233');
    expect(correo(fetch).subject).toBe('CANCELADA · sáb 12-dic 14:00 · 4 pers · Marta López');
  });

  it('nombre hecho solo de caracteres de control → «Sin nombre», nunca vacío', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, nombre: '\r\n\t\u0000\u2028' }, 'cancelada', { fetch, env: ENV });
    expect(smsBody(fetch)).toBe('tobook · CANCELADA sáb 12-dic 14:00 · 4 pers · Sin nombre · 600112233');
    expect(correo(fetch).subject).toBe('CANCELADA · sáb 12-dic 14:00 · 4 pers · Sin nombre');
  });

  it('teléfono solo de controles → «sin teléfono» en vez de un hueco', async () => {
    const fetch = crearFetch();
    await avisar(LOCAL, { ...RESERVA, telefono: '\r\n\t' }, 'sin_confirmar', { fetch, env: ENV });
    expect(smsBody(fetch)).toContain('sin teléfono');
    expect(correo(fetch).subject).toBe('LLAMAR A CLIENTE (sin confirmar) · Marta López · sin teléfono');
  });

  it('todo sucio y larguísimo a la vez: SMS ≤ 160, una línea, con teléfono', async () => {
    for (const tipo of TIPOS) {
      const fetch = crearFetch();
      await avisar(
        LOCAL,
        {
          fecha: '2027-02-31\r\n',
          hora: '\t21:30\n',
          comensales: '4\r\n'.repeat(5),
          nombre: 'Ana\n'.repeat(100),
          telefono: '600\r\n112233',
          notas: 'x\r\n'.repeat(300),
          recado: 'y\u2028'.repeat(300),
        },
        tipo,
        { fetch, env: ENV }
      );
      const sms = smsBody(fetch);
      expect(sms.length, tipo).toBeLessThanOrEqual(160);
      expect(sms, tipo).not.toMatch(CONTROL);
      expect(sms, tipo).toContain('600 112233');
      expect(sms, tipo).not.toMatch(DIA_SEMANA);
      expect(correo(fetch).subject, tipo).not.toMatch(CONTROL);
    }
  });
});
