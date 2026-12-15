import type {
  ContactGegevenScopeSource,
  ContactgegevenFrontend,
  ContactgegevenSource,
  ContactgegevenType,
  DienstverlenerSource,
  VerifyVerificationRequestResponse,
  ZaakKanaal,
  ZaakVoorkeurZaakFrontend,
} from './klantcontact-profieldienst-types.ts';
import type { ScopeKanaalConfig } from './klantcontact-scope-kanalen.ts';
import type { ApiResponse } from '../../../universal/helpers/api.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import type { NotifyConfig } from '../notifynl/notifynl-client.ts';
import type { Sjablonen } from '../notifynl/notifynl-sjablonen.ts';
import type { OpenZaakConfig } from '../openzaak/openzaak-service-config.ts';

// Zet een zaakidentificatie om naar de `referentie` van een digitaal adres in OpenKlant.
// Geeft null als het resultaat niet geschikt is als referentie.
export type ZaakReferentieStrategy = (
  zaakIdentificatie: string
) => string | null;

// Alles wat per gemeente verschilt. De kern leest zelf geen omgevingsvariabelen.
export type GemeenteKlantcontactConfig = {
  profielservice: { url?: string };
  // Basis-URL en token van de Klantinteracties API. Alleen nodig bij de `openklant`-backend.
  openKlant?: { url?: string; token?: string };
  // Nodig voor `zaakIsVanGebruiker`. Zonder Open Zaak weigert de controle altijd (fail closed).
  openZaak?: OpenZaakConfig;
  // Verificaties en bevestigingen per sms of e-mail gebruiken elk een eigen sjabloon.
  notifyNl?: NotifyConfig & { sjablonen: Sjablonen };
  // Voor de verificatie van een telefoonnummer: de BFF maakt de code zelf en verstuurt hem met NotifyNL (sjabloon
  // `verificatieSms`). `secret` is het geheim waarmee de code wordt berekend. Zonder notifyNl of geheim is er geen
  // verificatie en wordt er geen telefoonnummer toegevoegd.
  verificatie?: { secret?: string };
  zaakVoorkeur: {
    referentie: ZaakReferentieStrategy;
    kanalen: ZaakKanaal[];
  };
  // Een keuze voor alle zaken van een thema. Zonder deze instelling kent de gemeente geen themakeuze.
  // `kanalen` zijn de toegestane kanalen per thema (scope-kanalen), `scopes` koppelt een thema aan de
  // dienst waaronder de profielservice het contactgegeven bewaart.
  themaVoorkeur?: {
    kanalen: ScopeKanaalConfig;
    scopes: Record<string, ContactGegevenScopeSource>;
    titels?: Record<string, string>;
  };
  // Bij OpenKlant komen de toegestane thema's per gebruiker uit de eigen OpenZaak-zaaktypen.
  themaVoorkeurUitOpenZaak?: boolean;
};

export type CreateContactgegevenOptions = {
  referentie?: string;
  isDefault?: boolean;
  scope?: ContactGegevenScopeSource;
};

export type VerifyVerificationRequestProps = {
  value: string;
  code: string;
  type: ContactgegevenType;
};

// De operaties die de kern nodig heeft van het systeem waar de contactgegevens in staan.
export type KlantcontactBackend = {
  fetchContactgegevens: (
    authProfileAndToken: AuthProfileAndToken
  ) => Promise<ApiResponse<ContactgegevenSource[]>>;
  createContactgegeven: (
    authProfileAndToken: AuthProfileAndToken,
    contactgegevenType: ContactgegevenType,
    contactgegevenWaarde: string,
    options?: CreateContactgegevenOptions
  ) => Promise<ApiResponse<ContactgegevenFrontend>>;
  // OpenKlant kan de bestaande keuze rechtstreeks wijzigen. De profielservice
  // gebruikt de eerdere werkwijze van aanmaken en daarna opruimen.
  updateThemaContactgegeven?: (
    authProfileAndToken: AuthProfileAndToken,
    themaAdresId: string,
    scope: ContactGegevenScopeSource,
    kanaal: ZaakKanaal,
    waarde: string,
    // Alleen bij herstel van een onderbroken wissel met twee kanalen.
    anderKanaalId?: string
  ) => Promise<ApiResponse<ContactgegevenFrontend>>;
  deleteContactgegeven: (
    authProfileAndToken: AuthProfileAndToken,
    contactgegevenId: ContactgegevenSource['id']
  ) => Promise<ApiResponse<null>>;
  verifyContactgegeven: (
    authProfileAndToken: AuthProfileAndToken,
    props: VerifyVerificationRequestProps
  ) => Promise<ApiResponse<VerifyVerificationRequestResponse>>;
  zaakIsVanGebruiker: (
    authProfileAndToken: AuthProfileAndToken,
    zaakIdentificatie: string
  ) => Promise<ApiResponse<boolean>>;
  // Alleen zaken waarvan de klant initiator is. Standaard de open zaken. Bij statusupdates
  // selecteren we de betreffende zaken, inclusief een eventuele afsluiting.
  fetchZaken: (
    authProfileAndToken: AuthProfileAndToken,
    gewijzigdeZaken?: ReadonlySet<string>
  ) => Promise<ApiResponse<ZaakVoorkeurZaakFrontend[]>>;
};

// De profielservice kent ook diensten waarvoor een gebruiker zich heeft aangesloten.
export type ProfielserviceBackend = KlantcontactBackend & {
  fetchDienstverlener: (
    authProfileAndToken: AuthProfileAndToken,
    dienstverlenerNaam?: string
  ) => Promise<ApiResponse<DienstverlenerSource>>;
};
