import {
  createVerificatieDienst,
  maakVerificatieCode,
} from './klantcontact-verificatie.ts';
import type { NotifyClient } from '../notifynl/notifynl-client.ts';
import { getAuthProfileAndToken } from '../../../testing/utils.ts';
import { logger } from '../../logging.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';

vi.mock('../../logging.ts', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

// Verzonnen waarden.
const SECRET = 'een-lang-verzonnen-geheim-voor-de-tests';
const NUMMER = '+31612345678';
const MINUUT = 60 * 1000;

function getAuth(id = '999990019'): AuthProfileAndToken {
  const auth = getAuthProfileAndToken();

  return { ...auth, profile: { ...auth.profile, id } };
}

function getNotifyClient(overrides: Partial<NotifyClient> = {}) {
  return {
    verstuurEmail: vi.fn().mockResolvedValue({ id: 'notify-1' }),
    verstuurSms: vi.fn().mockResolvedValue({ id: 'notify-2' }),
    ...overrides,
  } satisfies NotifyClient;
}

// Een klok die de test zelf vooruit zet, zodat verlopen codes en blokkades zonder wachten te testen zijn.
function getKlok(start = Date.UTC(2026, 11, 10, 12, 0, 0)) {
  let nu = start;

  return {
    now: () => nu,
    verder: (ms: number) => {
      nu += ms;
    },
  };
}

function getCode(notifyClient: ReturnType<typeof getNotifyClient>, index = 0) {
  return vi.mocked(notifyClient.verstuurSms).mock.calls[index][1]
    .personalisation.code;
}

describe('maakVerificatieCode', () => {
  test('geeft zes cijfers en dezelfde code voor dezelfde gebruiker, nummer en venster', () => {
    const code = maakVerificatieCode(SECRET, `abc:${NUMMER}`, 100);

    expect(code).toMatch(/^\d{6}$/);
    expect(maakVerificatieCode(SECRET, `abc:${NUMMER}`, 100)).toBe(code);
  });

  test('geeft een andere code voor een ander venster, nummer, gebruiker of geheim', () => {
    const code = maakVerificatieCode(SECRET, `abc:${NUMMER}`, 100);

    expect(maakVerificatieCode(SECRET, `abc:${NUMMER}`, 101)).not.toBe(code);
    expect(maakVerificatieCode(SECRET, 'abc:+31687654321', 100)).not.toBe(code);
    expect(maakVerificatieCode(SECRET, `xyz:${NUMMER}`, 100)).not.toBe(code);
    expect(maakVerificatieCode('ander-geheim', `abc:${NUMMER}`, 100)).not.toBe(
      code
    );
  });
});

describe('createVerificatieDienst', () => {
  test('geeft niets terug zonder NotifyNL-client of zonder geheim (fail closed)', () => {
    expect(createVerificatieDienst({ secret: SECRET })).toBeNull();
    expect(
      createVerificatieDienst({ notifyClient: getNotifyClient() })
    ).toBeNull();
  });
});

describe('stuurCode', () => {
  test('verstuurt een sms met het sjabloon verificatieSms en de zescijferige code', async () => {
    const notifyClient = getNotifyClient();
    const dienst = createVerificatieDienst({ notifyClient, secret: SECRET })!;

    const resultaat = await dienst.stuurCode(getAuth(), NUMMER);

    expect(resultaat.status).toBe('OK');
    expect(notifyClient.verstuurSms).toHaveBeenCalledTimes(1);
    expect(notifyClient.verstuurSms).toHaveBeenCalledWith('verificatieSms', {
      telefoonnummer: NUMMER,
      personalisation: { code: expect.stringMatching(/^\d{6}$/) },
    });
  });

  test('geeft een foutresultaat en logt zonder nummer of code als NotifyNL de sms weigert', async () => {
    vi.mocked(logger.error).mockClear();
    const notifyClient = getNotifyClient({
      verstuurSms: vi.fn().mockRejectedValue(new Error('HTTP 400 | Fout')),
    });
    const dienst = createVerificatieDienst({ notifyClient, secret: SECRET })!;

    const resultaat = await dienst.stuurCode(getAuth(), NUMMER);

    expect(resultaat).toMatchObject({
      status: 'ERROR',
      content: null,
      code: 502,
    });
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
      '612345678'
    );
  });

  test('geeft een foutresultaat als het sjabloon niet is ingesteld', async () => {
    const notifyClient = getNotifyClient({
      verstuurSms: vi.fn(() => {
        throw new Error(
          'Sjabloon verificatieSms: BFF_NOTIFYNL_TEMPLATE_VERIFICATIE_SMS ontbreekt of is ongeldig'
        );
      }),
    });
    const dienst = createVerificatieDienst({ notifyClient, secret: SECRET })!;

    const resultaat = await dienst.stuurCode(getAuth(), NUMMER);

    expect(resultaat).toMatchObject({ status: 'ERROR', code: 502 });
  });

  test('staat maximaal drie codes per uur toe voor dezelfde gebruiker en hetzelfde nummer', async () => {
    const klok = getKlok();
    const notifyClient = getNotifyClient();
    const dienst = createVerificatieDienst({
      notifyClient,
      secret: SECRET,
      now: klok.now,
    })!;

    for (let i = 0; i < 3; i++) {
      expect((await dienst.stuurCode(getAuth(), NUMMER)).status).toBe('OK');
    }

    expect(await dienst.stuurCode(getAuth(), NUMMER)).toMatchObject({
      status: 'ERROR',
      code: 429,
    });
    expect(notifyClient.verstuurSms).toHaveBeenCalledTimes(3);

    klok.verder(61 * MINUUT);

    expect((await dienst.stuurCode(getAuth(), NUMMER)).status).toBe('OK');
  });
});

describe('controleerCode', () => {
  async function stuurEnPak(klok = getKlok()) {
    const notifyClient = getNotifyClient();
    const dienst = createVerificatieDienst({
      notifyClient,
      secret: SECRET,
      now: klok.now,
    })!;

    await dienst.stuurCode(getAuth(), NUMMER);

    return {
      dienst,
      klok,
      notifyClient,
      code: getCode(notifyClient) as string,
    };
  }

  test('accepteert de code uit de sms', async () => {
    const { dienst, code } = await stuurEnPak();

    expect(dienst.controleerCode(getAuth(), NUMMER, code)).toEqual({
      status: 'OK',
      content: { verified: true },
    });
  });

  test('accepteert de code nog in het volgende venster (tot 10 minuten) maar niet daarna', async () => {
    const { dienst, klok, code } = await stuurEnPak();

    klok.verder(9 * MINUUT);

    expect(dienst.controleerCode(getAuth(), NUMMER, code).content).toEqual({
      verified: true,
    });

    klok.verder(6 * MINUUT);

    expect(dienst.controleerCode(getAuth(), NUMMER, code).content).toEqual({
      verified: false,
    });
  });

  test('weigert een onjuiste code zonder foutresultaat', async () => {
    const { dienst, code } = await stuurEnPak();
    const fout = code === '000000' ? '111111' : '000000';

    expect(dienst.controleerCode(getAuth(), NUMMER, fout)).toEqual({
      status: 'OK',
      content: { verified: false },
    });
  });

  test('weigert de code van een andere gebruiker en voor een ander nummer', async () => {
    const { dienst, code } = await stuurEnPak();

    expect(
      dienst.controleerCode(getAuth('999990020'), NUMMER, code).content
    ).toEqual({ verified: false });
    expect(
      dienst.controleerCode(getAuth(), '+31687654321', code).content
    ).toEqual({ verified: false });
  });

  test('blokkeert na vijf foute pogingen, ook voor de juiste code, en geeft daarna weer vrij', async () => {
    const { dienst, klok, notifyClient, code } = await stuurEnPak();
    const fout = code === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      expect(dienst.controleerCode(getAuth(), NUMMER, fout).content).toEqual({
        verified: false,
      });
    }

    expect(dienst.controleerCode(getAuth(), NUMMER, code)).toMatchObject({
      status: 'ERROR',
      code: 429,
    });

    klok.verder(16 * MINUUT);

    // De oude code is na 16 minuten verlopen, dus vraag een nieuwe aan. De blokkade is dan voorbij.
    await dienst.stuurCode(getAuth(), NUMMER);

    expect(
      dienst.controleerCode(
        getAuth(),
        NUMMER,
        getCode(notifyClient, 1) as string
      ).content
    ).toEqual({ verified: true });
  });

  test('telt foute pogingen weer vanaf nul na een geslaagde controle', async () => {
    const { dienst, code } = await stuurEnPak();
    const fout = code === '000000' ? '111111' : '000000';

    for (let i = 0; i < 4; i++) {
      dienst.controleerCode(getAuth(), NUMMER, fout);
    }

    expect(dienst.controleerCode(getAuth(), NUMMER, code).content).toEqual({
      verified: true,
    });

    for (let i = 0; i < 4; i++) {
      expect(dienst.controleerCode(getAuth(), NUMMER, fout).status).toBe('OK');
    }
  });
});

describe('verificatie per e-mail', () => {
  const EMAIL = 'Mokum@example.org';

  function getEmailCode(
    notifyClient: ReturnType<typeof getNotifyClient>,
    index = 0
  ) {
    return vi.mocked(notifyClient.verstuurEmail).mock.calls[index][1]
      .personalisation.code;
  }

  test('verstuurt een e-mail met het sjabloon verificatieEmail en geen sms', async () => {
    const notifyClient = getNotifyClient();
    const dienst = createVerificatieDienst({
      notifyClient,
      secret: SECRET,
    })!;

    const response = await dienst.stuurCode(getAuth(), EMAIL, 'email');

    expect(response).toEqual({ status: 'OK', content: null });
    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'verificatieEmail',
      {
        emailAdres: EMAIL,
        personalisation: { code: expect.stringMatching(/^\d{6}$/) },
      }
    );
    expect(notifyClient.verstuurSms).not.toHaveBeenCalled();
  });

  test('accepteert de code uit de e-mail, ook met andere hoofdletters in het adres', async () => {
    const notifyClient = getNotifyClient();
    const dienst = createVerificatieDienst({
      notifyClient,
      secret: SECRET,
    })!;

    await dienst.stuurCode(getAuth(), EMAIL, 'email');
    const code = getEmailCode(notifyClient) as string;

    expect(
      dienst.controleerCode(getAuth(), 'mokum@example.org ', code)
    ).toEqual({ status: 'OK', content: { verified: true } });
    expect(dienst.controleerCode(getAuth(), 'ander@example.org', code)).toEqual(
      { status: 'OK', content: { verified: false } }
    );
  });

  test('geeft een foutresultaat en logt zonder adres of code als NotifyNL de e-mail weigert', async () => {
    vi.mocked(logger.error).mockClear();
    const notifyClient = getNotifyClient({
      verstuurEmail: vi.fn().mockRejectedValue(new Error('HTTP 400 | Fout')),
    });
    const dienst = createVerificatieDienst({
      notifyClient,
      secret: SECRET,
    })!;

    const response = await dienst.stuurCode(getAuth(), EMAIL, 'email');

    expect(response).toMatchObject({ status: 'ERROR', code: 502 });
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
      EMAIL
    );
  });
});
