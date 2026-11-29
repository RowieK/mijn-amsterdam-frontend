import { decodeProtectedHeader, jwtVerify } from 'jose';

import {
  maakNotifyJwt,
  parseNotifyApiKey,
  checkNotifyConfig,
} from './zgw-demo-mail-notifynl.ts';

// Verzonnen waarden, dit is niet de echte sleutel.
const SERVICE_ID = '26785a09-ab16-4eb0-8407-a37497a57506';
const SECRET = '3d844edf-8d35-48ac-975b-e847b4f122b0';
const API_KEY = `demo-key-${SERVICE_ID}-${SECRET}`;

describe('parseNotifyApiKey', () => {
  test('splitst een sleutel in naam, service-id en geheim', () => {
    expect(parseNotifyApiKey(API_KEY)).toEqual({
      naam: 'demo-key',
      serviceId: SERVICE_ID,
      secret: SECRET,
    });
  });

  test('geeft null voor een ongeldige sleutel', () => {
    expect(parseNotifyApiKey('geen-sleutel')).toBeNull();
    expect(parseNotifyApiKey('')).toBeNull();
  });
});

describe('maakNotifyJwt', () => {
  test('ondertekent met HS256 en het geheim, met het service-id als iss', async () => {
    const naNu = Math.floor(Date.now() / 1000);
    const jwt = await maakNotifyJwt(API_KEY);

    expect(decodeProtectedHeader(jwt)).toMatchObject({
      alg: 'HS256',
      typ: 'JWT',
    });

    const { payload } = await jwtVerify(jwt, new TextEncoder().encode(SECRET), {
      issuer: SERVICE_ID,
    });

    expect(payload.iat).toBeGreaterThanOrEqual(naNu - 2);
    expect(payload.iat).toBeLessThanOrEqual(naNu + 2);
  });

  test('geeft bij een ongeldige sleutel een fout zonder de sleutel zelf', async () => {
    await expect(maakNotifyJwt('kapot')).rejects.toThrow(
      new Error('Ongeldige NotifyNL API-sleutel')
    );
  });
});

describe('checkNotifyConfig', () => {
  test('geeft geen problemen bij een geldige sleutel en een sjabloon-id', () => {
    expect(
      checkNotifyConfig({ apiKey: API_KEY, templateId: 'template-1' })
    ).toEqual([]);
  });

  test('meldt een ontbrekende sleutel en een ontbrekend sjabloon-id', () => {
    expect(checkNotifyConfig({})).toEqual([
      'BFF_NOTIFYNL_API_KEY ontbreekt',
      'BFF_NOTIFYNL_TEMPLATE_ID ontbreekt',
    ]);
  });

  test('meldt een sleutel met het verkeerde formaat, zonder de sleutel te tonen', () => {
    expect(
      checkNotifyConfig({ apiKey: 'kapot', templateId: 'template-1' })
    ).toEqual([
      'BFF_NOTIFYNL_API_KEY heeft niet het formaat {naam}-{service-id}-{geheim}',
    ]);
  });
});
