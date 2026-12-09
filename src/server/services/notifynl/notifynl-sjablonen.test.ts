import { SJABLONEN, leesSjablonen } from './notifynl-sjablonen.ts';

// Verzonnen waarden, dit zijn niet de echte sjablonen.
const EMAIL_ID = '5412df4f-4840-4d35-820f-a613b2003e9f';
const SMS_ID = '9b1c2e7a-3d54-4f60-8a1e-0c7d5e2f4a11';

const volledigeEnv = {
  BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS: SMS_ID,
};

describe('leesSjablonen', () => {
  test('geeft elke gebeurtenis een eigen template-id uit een eigen variabele', () => {
    const { sjablonen, problemen } = leesSjablonen(volledigeEnv);

    expect(sjablonen.zaakvoorkeurEmail).toBe(EMAIL_ID);
    expect(sjablonen.zaakvoorkeurSms).toBe(SMS_ID);
    expect(problemen).toEqual([]);
  });

  test('gebruikt voor elke gebeurtenis een andere variabele', () => {
    const namen = Object.values(SJABLONEN).map(({ envNaam }) => envNaam);

    expect(new Set(namen).size).toBe(namen.length);
  });

  test('meldt een ontbrekende variabele met de gebeurtenis en de naam van de variabele', () => {
    const { sjablonen, problemen } = leesSjablonen({
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: EMAIL_ID,
    });

    expect(sjablonen.zaakvoorkeurSms).toBeUndefined();
    expect(problemen).toEqual([
      expect.stringContaining('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS'),
    ]);
    expect(problemen[0]).toContain('zaakvoorkeurSms');
  });

  test('laat een goed sjabloon bruikbaar als een ander sjabloon ontbreekt', () => {
    const { sjablonen } = leesSjablonen({
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: EMAIL_ID,
    });

    expect(sjablonen.zaakvoorkeurEmail).toBe(EMAIL_ID);
  });

  test('weigert een template-id dat geen UUID is, zonder de waarde te noemen', () => {
    // Een verkeerd geplakte waarde kan een sleutel zijn, dus die hoort niet in een melding of log.
    const verkeerd = 'geheime-waarde-die-geen-uuid-is';
    const { sjablonen, problemen } = leesSjablonen({
      ...volledigeEnv,
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS: verkeerd,
    });

    expect(sjablonen.zaakvoorkeurSms).toBeUndefined();
    expect(problemen).toHaveLength(1);
    expect(problemen[0]).toContain('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS');
    expect(problemen[0]).not.toContain(verkeerd);
  });

  test('behandelt een lege variabele als ontbrekend', () => {
    const { problemen } = leesSjablonen({
      ...volledigeEnv,
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: '  ',
    });

    expect(problemen).toEqual([
      expect.stringContaining('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL'),
    ]);
  });
});
