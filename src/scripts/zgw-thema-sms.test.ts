import { OMC_PRODUCTTEST_BSN } from './zgw-script-helpers.ts';
import { forTesting } from './zgw-thema-sms.ts';
import * as env from '../server/helpers/env.ts';

const { leesInvoer } = forTesting;
const account = '--account=testpersoon';
const zaken = ['--zaak=WOZ-1', '--zaak=WOZ-2'];

describe('zgw:thema-sms', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('gebruikt de lokale DigiD-accountnaam en doet standaard een proef met beide zaken', () => {
    const zoek = vi
      .spyOn(env, 'getValueFromEnvByKey')
      .mockReturnValue('999990019');
    const invoer = leesInvoer([account, ...zaken]);
    expect(zoek).toHaveBeenCalledWith('MA_TEST_ACCOUNTS', 'testpersoon');
    expect(invoer).toMatchObject({
      auth: { profile: { id: '999990019', authMethod: 'digid' } },
      zaak: ['WOZ-1', 'WOZ-2'],
      verstuur: false,
    });
  });

  test('behoudt --bsn en vereist --verstuur voor verzending', () => {
    const args = ['--bsn=999990019', ...zaken];
    expect(leesInvoer(args).verstuur).toBe(false);
    expect(leesInvoer([...args, '--verstuur']).verstuur).toBe(true);
  });

  test.each([null, 'ongeldig', OMC_PRODUCTTEST_BSN])(
    'weigert een onbekend, ongeldig of gereserveerd account (%s)',
    (id) => {
      vi.spyOn(env, 'getValueFromEnvByKey').mockReturnValue(id);
      expect(leesInvoer([account, ...zaken, '--verstuur']).fout).toBeDefined();
    }
  );

  test.each([
    { args: zaken },
    { args: [account, '--bsn=999990019', ...zaken] },
    { args: ['--bsn=999990019v999990019', ...zaken] },
    { args: ['--bsn=999990019'] },
    { args: ['--bsn=999990019', '--zaak='] },
  ])('weigert ongeldige invoer $args', ({ args }) => {
    expect(leesInvoer(args).fout).toBeDefined();
  });
});
