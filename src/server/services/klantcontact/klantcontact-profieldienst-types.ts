export type ContactgegevenType =
  | 'Email'
  | 'Telefoonnummer'
  | 'ApplicatieId'
  // MA specifieke types, worden niet ondersteund in de profieldienst maar zijn wel onderdeel van de FE logica
  | 'Berichtenbox'
  | 'Postadres';

export type IdentificatieType = 'BSN' | 'KVK' | 'RSIN';

export type PartijIdentificatieSource = {
  identificatieType: string;
  identificatieNummer: string;
};

export type IdentificatieSource = PartijIdentificatieSource;

export type DienstSource = {
  id: string;
  beschrijving: string;
};

export type DienstverlenerSource = {
  naam: string;
  oin?: string;
  diensten?: DienstSource[];
};

export type ScopeSource = {
  partij: PartijIdentificatieSource;
  dienst: DienstSource;
};

export type VoorkeurSource = {
  id: string;
  voorkeurType: string;
  waarde: string;
  createdAt: string; // ISO date string
  lastUpdated: string; // ISO date string
  scopes: ScopeSource[];
};

export type ContactgegevenSource = {
  id: string;
  type: ContactgegevenType;
  waarde: string;
  isGeverifieerd: boolean;
  isDefault: boolean;
  referentie?: string | null; // OpenKlant DigitaalAdres.referentie, bij een zaakvoorkeur de zaakidentificatie
  createdAt: string | null; // ISO date string. Null bij Open Klant: een DigitaalAdres heeft geen aanmaakdatum.
  lastUpdated: string | null; // ISO date string. Null bij Open Klant, zie createdAt.
  scopes: ScopeSource[];
};

export type ContactProfieldienstResponseSource = {
  partijId: string;
  identificaties: IdentificatieSource[];
  voorkeuren: VoorkeurSource[];
  contactgegevens: ContactgegevenSource[];
};

export type ContactgegevenFrontend = {
  id: ContactgegevenSource['id'] | null;
  type: ContactgegevenType;
  value: string | null;
  dateModified: string | null; // ISO date string
  dateModifiedFormatted: string | null;
  isVerified?: boolean;
  disabled?: boolean;
};

export type ContactGegevenScopeSource = {
  dienstverlenerNaam: string;
  dienstNaam: string;
};

export type ContactgegevenPayloadSource = {
  identificatieType: IdentificatieType;
  identificatieNummer: string; // BSN of KVK nummer
  type: ContactgegevenSource['type'];
  waarde: string;
  scope?: ContactGegevenScopeSource;
  isDefault: boolean;
  referentie?: string; // De zaakidentificatie, zie ContactgegevenSource
};

export type ContactgegevenPerTypeFrontend = Record<
  ContactgegevenType,
  ContactgegevenFrontend
>;

// De kanalen die de OMC (NotifyNL) per zaak kan bedienen.
export type ZaakKanaal = Extract<
  ContactgegevenType,
  'Email' | 'Telefoonnummer'
>;

export type ZaakKanaalVoorkeurFrontend = {
  zaakIdentificatie: string;
  contactgegeven: ContactgegevenFrontend;
};

export type ZaakKanaalVoorkeurPayloadFrontend = {
  zaakIdentificatie: string;
  kanaal: ZaakKanaal;
  value: string;
};

// Een keuze die voor alle zaken van een thema geldt. In de profielservice is dit een contactgegeven
// met een scope. OpenKlant bewaart dezelfde koppeling als een themareferentie.
export type ThemaKanaalVoorkeurFrontend = {
  themaId: string;
  // Alleen bij opslaan, zodat een mislukte bevestiging los staat van de opgeslagen voorkeur.
  smsBevestigingMislukt?: boolean;
  contactgegeven: ContactgegevenFrontend;
};

export type ThemaKanaalVoorkeurPayloadFrontend = {
  themaId: string;
  kanaal: ZaakKanaal;
  value: string;
};

export type ZaakVoorkeurZaaktypeFrontend = {
  identificatie: string;
  omschrijving: string;
};

// Een zaak in OpenZaak waarmee we het thema van de klant bepalen.
export type ZaakVoorkeurZaakFrontend = {
  zaakIdentificatie: string;
  omschrijving: string;
  // De frontend toont de zaken per zaaktype. `null` als het zaaktype niet op te halen was.
  zaaktype: ZaakVoorkeurZaaktypeFrontend | null;
};

export type CommunicatievoorkeurenResponseFrontend = {
  standaardContactgegevens: ContactgegevenPerTypeFrontend | null;
  zaakKanaalVoorkeuren: ZaakKanaalVoorkeurFrontend[];
  themaKanaalVoorkeuren?: ThemaKanaalVoorkeurFrontend[];
  // De thema's waarvoor de BFF een themakeuze accepteert. Alleen daar toont de frontend die keuze.
  themaKeuzeThemaIds?: string[];
  // Onderscheid een onvolledige lijst van een profiel zonder open zaken.
  themasOnvolledig?: boolean;
  // Alle eigen e-mailadressen. standaardContactgegevens.Email is daar het eerste van.
  emailadressen?: ContactgegevenFrontend[];
  aangeslotenDiensten?: DienstSource[];
  // De open zaken voor de themalijst. Leeg als OpenZaak niet bereikbaar is.
  zaken?: ZaakVoorkeurZaakFrontend[];
};

export type DeleteContactgegevenResponseFrontend = {
  success: boolean;
};

type VerificationRequestBase = {
  identificatieNummer: string;
  identificatieType: IdentificatieType;
  verificatieCode: string;
};

export type VerifyVerificationRequestPayload =
  | (VerificationRequestBase & {
      email: string;
    })
  | (VerificationRequestBase & {
      telefoonnummer: string;
    });

export type VerifyVerificationRequestResponse = {
  verified: boolean;
};
