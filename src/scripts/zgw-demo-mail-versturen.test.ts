import { verstuurEmail } from './zgw-demo-mail-notifynl.ts';
import { remoteApiHost } from '../testing/setup.ts';
import { remoteApi } from '../testing/utils.ts';

// Verzonnen waarden, dit is niet de echte sleutel.
const API_KEY =
  'demo-key-26785a09-ab16-4eb0-8407-a37497a57506-3d844edf-8d35-48ac-975b-e847b4f122b0';

const config = {
  baseUrl: remoteApiHost,
  apiKey: API_KEY,
  templateId: 'template-1',
};

const bericht = {
  emailAdres: 'burger@example.nl',
  personalisation: { zaak: 'ZAAK-1', status: 'In behandeling' },
};

describe('verstuurEmail', () => {
  test('verstuurt het sjabloon naar het adres met de personalisatie en geeft het id terug', async () => {
    let body: unknown;
    let authorization: string | undefined;

    remoteApi
      .post('/v2/notifications/email')
      .reply(function (_uri, requestBody) {
        authorization = this.req.headers.authorization;
        body = requestBody;

        return [201, { id: 'notificatie-1' }];
      });

    await expect(verstuurEmail(config, bericht)).resolves.toEqual({
      id: 'notificatie-1',
    });

    expect(body).toEqual({
      email_address: 'burger@example.nl',
      template_id: 'template-1',
      personalisation: { zaak: 'ZAAK-1', status: 'In behandeling' },
    });
    expect(authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  test('geeft bij een fout van NotifyNL de status en de melding, zonder het e-mailadres', async () => {
    remoteApi.post('/v2/notifications/email').reply(400, {
      status_code: 400,
      errors: [
        {
          error: 'BadRequestError',
          message: 'Cannot send to this recipient using a team-only API key',
        },
      ],
    });

    await expect(verstuurEmail(config, bericht)).rejects.toThrow(
      new Error(
        'HTTP 400 | BadRequestError: Cannot send to this recipient using a team-only API key'
      )
    );
  });
});
