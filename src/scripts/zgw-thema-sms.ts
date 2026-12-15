// Test de verwerking van één groep statuswijzigingen. Zonder --verstuur alleen lezen.
// Gebruik --account=<dev-account> om het BSN uit de opdracht en de terminaluitvoer te houden.
import '../server/helpers/load-env.ts';

import { parseArgs } from 'node:util';

import { getAuth, OMC_PRODUCTTEST_BSN, regel } from './zgw-script-helpers.ts';
import { getValueFromEnvByKey } from '../server/helpers/env.ts';
import {
  klantcontactBackend,
  klantcontactConfig,
  notifyClient,
} from '../server/services/klantcontact/klantcontact-backend.ts';
import { verwerkThemaUpdates } from '../server/services/klantcontact/klantcontact-thema-updates.ts';
import { IS_DEVELOPMENT } from '../universal/config/env.ts';

function leesInvoer(args: string[]) {
  const {
    values: { account, bsn, zaak, verstuur },
  } = parseArgs({
    args,
    options: {
      account: { type: 'string' },
      bsn: { type: 'string' },
      zaak: { type: 'string', multiple: true },
      verstuur: { type: 'boolean', default: false },
    },
  });
  if ([account, bsn].filter((waarde) => waarde !== undefined).length !== 1) {
    return { fout: 'Kies één testpersoon via --account=... of --bsn=...' };
  }
  // Gebruik dezelfde koppeling als de lokale DigiD-login.
  const testBsn =
    account === undefined
      ? bsn
      : getValueFromEnvByKey('MA_TEST_ACCOUNTS', account);
  const auth = getAuth({ bsn: testBsn ?? undefined });
  if (
    !auth ||
    !/^\d{9}$/.test(auth.profile.id) ||
    auth.profile.id === OMC_PRODUCTTEST_BSN
  ) {
    return {
      fout: 'Geen geldige testpersoon. Controleer de accountnaam in MA_TEST_ACCOUNTS of gebruik een test-BSN van negen cijfers.',
    };
  }
  if (!zaak?.length || zaak.some((id) => !id.trim())) {
    return { fout: 'Geef minimaal één zaak op via --zaak=...' };
  }
  return { auth, zaak, verstuur };
}

async function main() {
  if (!IS_DEVELOPMENT) {
    regel('Dit script draait alleen in de ontwikkelomgeving.');
    process.exitCode = 1;
    return;
  }
  const invoer = leesInvoer(process.argv.slice(2));
  if (invoer.fout !== undefined) {
    regel(invoer.fout);
    process.exitCode = 1;
    return;
  }
  const { auth, zaak, verstuur } = invoer;
  if (
    verstuur &&
    (!notifyClient || !klantcontactConfig.notifyNl?.sjablonen.themaUpdateSms)
  ) {
    regel(
      'Controleer BFF_NOTIFYNL_API_KEY en BFF_NOTIFYNL_TEMPLATE_THEMAUPDATE_SMS.'
    );
    process.exitCode = 1;
    return;
  }
  const response = await verwerkThemaUpdates(
    auth,
    klantcontactBackend,
    klantcontactConfig,
    zaak,
    verstuur && notifyClient
      ? { proef: false, client: notifyClient }
      : { proef: true }
  );
  if (response.status !== 'OK') {
    regel(response.status === 'ERROR' ? response.message : 'Geen resultaat');
    process.exitCode = 1;
    return;
  }

  if (!verstuur) {
    regel('Proef zonder verzending.');
  }
  regel(`Aantal themameldingen per sms: ${response.content.length}`);
  for (const { thema, status } of response.content) {
    regel(`${thema}: ${status}`);
    if (status === 'mislukt') {
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) {
  await main();
}

export const forTesting = { leesInvoer };
