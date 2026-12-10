import { remoteApiHost } from '../../../testing/setup.ts';
import { remoteApi } from '../../../testing/utils.ts';
import {
  createNotifyNlClient,
  type VerstuurConfig,
  NotifyVerzendFout,
  verstuurEmail,
  verstuurSms,
} from './notifynl-client.ts';

// Verzonnen waarden, dit is niet de echte sleutel.
const SERVICE_ID = '26785a09-ab16-4eb0-8407-a37497a57506';
const SECRET = '3d844edf-8d35-48ac-975b-e847b4f122b0';
const API_KEY = `demo-key-${SERVICE_ID}-${SECRET}`;
const PAD = '/v2/notifications/email';

const config: VerstuurConfig = {
  baseUrl: remoteApiHost,
  apiKey: API_KEY,
  templateId: 'template-1',
};

const bericht = {
  emailAdres: 'burger@example.org',
  personalisation: { zaak: 'Z-24-2238078' },
};

// wachttijdMs: 0 in alle tests hieronder, anders wacht de testsuite daadwerkelijk op de retries.
describe('verstuurEmail', () => {
  test('geeft het id terug bij een geslaagde verzending, zonder te hoeven herhalen', async () => {
    remoteApi.post(PAD).reply(200, { id: 'notify-1' });

    const resultaat = await verstuurEmail(config, bericht, { wachttijdMs: 0 });

    expect(resultaat).toEqual({ id: 'notify-1' });
  });

  test('probeert opnieuw na een 5xx en geeft bij succes alsnog het id terug', async () => {
    remoteApi.post(PAD).reply(503);
    remoteApi.post(PAD).reply(200, { id: 'notify-2' });

    const resultaat = await verstuurEmail(config, bericht, { wachttijdMs: 0 });

    expect(resultaat).toEqual({ id: 'notify-2' });
  });

  test('probeert opnieuw na een verbindingsfout (geen HTTP-respons) en geeft bij succes het id terug', async () => {
    remoteApi.post(PAD).replyWithError('socket hang up');
    remoteApi.post(PAD).reply(200, { id: 'notify-3' });

    const resultaat = await verstuurEmail(config, bericht, { wachttijdMs: 0 });

    expect(resultaat).toEqual({ id: 'notify-3' });
  });

  test('geeft op na het maximum aantal pogingen bij aanhoudende 5xx-fouten', async () => {
    remoteApi.post(PAD).reply(500);
    remoteApi.post(PAD).reply(500);
    remoteApi.post(PAD).reply(500);

    await expect(
      verstuurEmail(config, bericht, { wachttijdMs: 0, maxPogingen: 3 })
    ).rejects.toThrow(/HTTP 500/);
  });

  test('probeert niet opnieuw bij een 4xx: dat is geen tijdelijke storing', async () => {
    // Slechts één interceptor: als verstuurEmail hier toch opnieuw zou proberen, is er geen
    // tweede interceptor om op te matchen en faalt de test met een andere foutmelding.
    remoteApi
      .post(PAD)
      .reply(400, {
        errors: [
          { error: 'BadRequestError', message: 'email_address is not a valid email address' },
        ],
      });

    await expect(
      verstuurEmail(config, bericht, { wachttijdMs: 0 })
    ).rejects.toThrow(/email_address is not a valid email address/);
  });

  test('respecteert een lager ingesteld maximum aantal pogingen', async () => {
    remoteApi.post(PAD).reply(500);

    await expect(
      verstuurEmail(config, bericht, { wachttijdMs: 0, maxPogingen: 1 })
    ).rejects.toThrow(NotifyVerzendFout);
  });
});

const SMS_PAD = '/v2/notifications/sms';

const smsBericht = {
  telefoonnummer: '+31612345678',
  personalisation: { zaak: 'Z-24-2238078' },
};

describe('verstuurSms', () => {
  test('stuurt template, telefoonnummer en personalisatie naar het sms-pad en geeft het id terug', async () => {
    remoteApi
      .post(SMS_PAD, {
        phone_number: '+31612345678',
        template_id: 'template-1',
        personalisation: { zaak: 'Z-24-2238078' },
      })
      .matchHeader('authorization', /^Bearer .+\..+\..+$/)
      .reply(201, { id: 'sms-1' });

    const resultaat = await verstuurSms(config, smsBericht, {
      wachttijdMs: 0,
    });

    expect(resultaat).toEqual({ id: 'sms-1' });
  });

  test('probeert opnieuw na een 5xx en geeft bij succes alsnog het id terug', async () => {
    remoteApi.post(SMS_PAD).reply(503);
    remoteApi.post(SMS_PAD).reply(201, { id: 'sms-2' });

    const resultaat = await verstuurSms(config, smsBericht, {
      wachttijdMs: 0,
    });

    expect(resultaat).toEqual({ id: 'sms-2' });
  });

  test('probeert niet opnieuw bij een ongeldig telefoonnummer (400) en noemt het nummer niet in de fout', async () => {
    // Slechts één interceptor: bij een herhaling zou de test met een andere foutmelding falen.
    remoteApi.post(SMS_PAD).reply(400, {
      errors: [
        { error: 'ValidationError', message: 'phone_number Not a valid number' },
      ],
    });

    const fout = await verstuurSms(config, smsBericht, {
      wachttijdMs: 0,
    }).catch((e: unknown) => e);

    expect(fout).toBeInstanceOf(NotifyVerzendFout);
    expect((fout as NotifyVerzendFout).status).toBe(400);
    expect((fout as NotifyVerzendFout).message).toMatch(/Not a valid number/);
    expect((fout as NotifyVerzendFout).message).not.toContain('612345678');
  });
});

describe('createNotifyNlClient', () => {
  const sjablonen = {
    zaakvoorkeurEmail: 'e0e0e0e0-0000-4000-8000-000000000001',
    zaakvoorkeurSms: 'a0a0a0a0-0000-4000-8000-000000000002',
  };

  test('verstuurSms gebruikt het template-id van het sms-sjabloon', async () => {
    const client = createNotifyNlClient(
      { baseUrl: remoteApiHost, apiKey: API_KEY },
      sjablonen
    );

    remoteApi
      .post(SMS_PAD, {
        phone_number: '+31612345678',
        template_id: sjablonen.zaakvoorkeurSms,
        personalisation: { zaak: 'Z-24-2238078' },
      })
      .reply(201, { id: 'sms-3' });

    await expect(
      client.verstuurSms('zaakvoorkeurSms', smsBericht)
    ).resolves.toEqual({ id: 'sms-3' });
  });

  test('geeft een duidelijke fout als het template-id van het sjabloon ontbreekt', () => {
    const client = createNotifyNlClient(
      { baseUrl: remoteApiHost, apiKey: API_KEY },
      {}
    );

    expect(() => client.verstuurSms('zaakvoorkeurSms', smsBericht)).toThrow(
      /BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS ontbreekt/
    );
  });
});
