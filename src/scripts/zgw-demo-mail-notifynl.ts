// NotifyNL-kant van het demoscript: de API-sleutel verwerken en de JWT maken waarmee de API wordt aangeroepen.
import axios from 'axios';
import { SignJWT } from 'jose';

import { joinApiUrl } from '../server/helpers/zgw-api-helpers.ts';

export type NotifyApiKey = {
  naam: string;
  serviceId: string;
  secret: string;
};

// Een sleutel heeft het formaat {naam}-{service-id}-{geheim}. Service-id en geheim zijn een UUID.
const NOTIFY_API_KEY_PATTERN =
  /^(.+)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function parseNotifyApiKey(apiKey: string): NotifyApiKey | null {
  const match = NOTIFY_API_KEY_PATTERN.exec(apiKey);

  if (!match) {
    return null;
  }

  const [, naam, serviceId, secret] = match;

  return { naam, serviceId, secret };
}

// De JWT is 30 seconden geldig, dus maak hem vlak voor elke aanroep. De foutmelding bevat de sleutel niet.
export async function maakNotifyJwt(apiKey: string): Promise<string> {
  const notifyApiKey = parseNotifyApiKey(apiKey);

  if (!notifyApiKey) {
    throw new Error('Ongeldige NotifyNL API-sleutel');
  }

  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(notifyApiKey.serviceId)
    .setIssuedAt()
    .sign(new TextEncoder().encode(notifyApiKey.secret));
}

export type NotifyConfig = {
  baseUrl: string;
  apiKey: string;
  templateId: string;
};

export type EmailBericht = {
  emailAdres: string;
  personalisation: Record<string, string>;
};

const TIMEOUT_MS = 15_000;

// NotifyNL antwoordt bij een fout met { status_code, errors: [{ error, message }] }. Daar staat het adres niet in.
function formatNotifyFout(status: number, data: unknown): string {
  const { errors } = (data ?? {}) as {
    errors?: { error?: string; message?: string }[];
  };

  return [
    `HTTP ${status}`,
    ...(errors ?? []).map(({ error, message }) =>
      [error, message].filter(Boolean).join(': ')
    ),
  ]
    .filter(Boolean)
    .join(' | ');
}

export async function verstuurEmail(
  { baseUrl, apiKey, templateId }: NotifyConfig,
  { emailAdres, personalisation }: EmailBericht
): Promise<{ id: string }> {
  const jwt = await maakNotifyJwt(apiKey);

  const response = await axios.request({
    method: 'POST',
    url: joinApiUrl(baseUrl, '/v2/notifications/email'),
    data: {
      email_address: emailAdres,
      template_id: templateId,
      personalisation,
    },
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    timeout: TIMEOUT_MS,
    validateStatus: () => true,
  });

  if (response.status >= 300) {
    throw new Error(formatNotifyFout(response.status, response.data));
  }

  return { id: (response.data as { id: string }).id };
}

// De meldingen noemen alleen de naam van de variabele en nooit de waarde.
export function checkNotifyConfig({
  apiKey,
  templateId,
}: {
  apiKey?: string;
  templateId?: string;
}): string[] {
  return [
    !apiKey && 'BFF_NOTIFYNL_API_KEY ontbreekt',
    apiKey &&
      !parseNotifyApiKey(apiKey) &&
      'BFF_NOTIFYNL_API_KEY heeft niet het formaat {naam}-{service-id}-{geheim}',
    !templateId && 'BFF_NOTIFYNL_TEMPLATE_ID ontbreekt',
  ].filter((probleem): probleem is string => !!probleem);
}
