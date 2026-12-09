import { remoteApiHost } from '../../../testing/setup.ts';
import { remoteApi } from '../../../testing/utils.ts';
import {
  type VerstuurConfig,
  NotifyVerzendFout,
  verstuurEmail,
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
