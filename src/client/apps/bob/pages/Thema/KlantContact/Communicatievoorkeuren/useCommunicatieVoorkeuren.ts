import { useParams } from 'react-router';

import { ContactgegevenByTypeLabels } from './CommunicatieVoorkeuren-config.ts';
import {
  getEmailadressen,
  getStandaardEmailadres,
  sorteerEmailadressen,
} from './CommunicatieVoorkeuren-helpers.ts';
import type {
  ContactgegevenType,
  ContactgegevenFrontend,
  ThemaKanaalVoorkeurFrontend,
  ThemaKanaalVoorkeurPayloadFrontend,
  VerifyVerificationRequestResponse,
  ZaakKanaalVoorkeurFrontend,
  ZaakKanaalVoorkeurPayloadFrontend,
} from '../../../../../../../server/services/klantcontact/klantcontact-profieldienst-types.ts';
import type { ApiResponse } from '../../../../../../../universal/helpers/api.ts';
import {
  capitalizeFirstLetter,
  lowercaseFirstLetter,
} from '../../../../../../../universal/helpers/text.ts';
import {
  sendFormPostRequest,
  useBffApi,
} from '../../../../../../hooks/api/useBffApi.ts';
import {
  useAppStateStore,
  type AppStateStore,
} from '../../../../../../hooks/useAppStateStore.ts';
import { BFFApiUrls } from '../../../../config/api.ts';
import {
  type InstelAction,
  themaConfig,
} from '../KlantContact-thema-config.ts';

type UpdateProps = {
  contactgegeven: Partial<Omit<ContactgegevenFrontend, 'type'>> & {
    type: ContactgegevenType;
  };
  appState: AppStateStore;
};

// Van e-mail kan de klant meerdere adressen hebben. De lijst wordt vervangen (mergeAppState voegt arrays per
// index samen) en het standaardadres blijft het eerste adres van de lijst. De store wordt hier direct gelezen:
// na een request is de render-snapshot van de hook verouderd.
function updateEmailadressenState(
  update: (huidige: ContactgegevenFrontend[]) => ContactgegevenFrontend[]
) {
  const { KLANT_CONTACT, setAppState } = useAppStateStore.getState();
  const communicatievoorkeuren = KLANT_CONTACT.content?.communicatievoorkeuren;

  if (!KLANT_CONTACT.content || !communicatievoorkeuren) {
    return;
  }

  const emailadressen = sorteerEmailadressen(
    update(
      getEmailadressen(
        communicatievoorkeuren.standaardContactgegevens,
        communicatievoorkeuren.emailadressen
      )
    )
  );

  setAppState({
    KLANT_CONTACT: {
      ...KLANT_CONTACT,
      content: {
        ...KLANT_CONTACT.content,
        communicatievoorkeuren: {
          ...communicatievoorkeuren,
          emailadressen,
          standaardContactgegevens:
            communicatievoorkeuren.standaardContactgegevens
              ? {
                  ...communicatievoorkeuren.standaardContactgegevens,
                  Email: getStandaardEmailadres(emailadressen),
                }
              : null,
        },
      },
    },
  });
}

function isZelfdeEmailadres(a: string | null, b: string | null) {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

function updateCommunicatievoorkeurState({
  contactgegeven,
  appState,
}: UpdateProps) {
  appState.mergeAppState('KLANT_CONTACT', {
    content: {
      communicatievoorkeuren: {
        standaardContactgegevens: {
          [contactgegeven.type]: contactgegeven,
        },
      },
    },
  });
}

// mergeAppState voegt arrays per index samen, dus de lijst met zaakvoorkeuren wordt vervangen.
// De store wordt hier direct gelezen: na een request is de render-snapshot van de hook verouderd.
function updateZaakKanaalVoorkeurenState(
  update: (
    huidige: ZaakKanaalVoorkeurFrontend[]
  ) => ZaakKanaalVoorkeurFrontend[]
) {
  const { KLANT_CONTACT, setAppState } = useAppStateStore.getState();
  const communicatievoorkeuren = KLANT_CONTACT.content?.communicatievoorkeuren;

  if (!KLANT_CONTACT.content || !communicatievoorkeuren) {
    return;
  }

  setAppState({
    KLANT_CONTACT: {
      ...KLANT_CONTACT,
      content: {
        ...KLANT_CONTACT.content,
        communicatievoorkeuren: {
          ...communicatievoorkeuren,
          zaakKanaalVoorkeuren: update(
            communicatievoorkeuren.zaakKanaalVoorkeuren ?? []
          ),
        },
      },
    },
  });
}

// Net als bij de zaakvoorkeuren wordt de lijst met themavoorkeuren vervangen en niet per index samengevoegd.
function updateThemaKanaalVoorkeurenState(
  update: (
    huidige: ThemaKanaalVoorkeurFrontend[]
  ) => ThemaKanaalVoorkeurFrontend[]
) {
  const { KLANT_CONTACT, setAppState } = useAppStateStore.getState();
  const communicatievoorkeuren = KLANT_CONTACT.content?.communicatievoorkeuren;

  if (!KLANT_CONTACT.content || !communicatievoorkeuren) {
    return;
  }

  setAppState({
    KLANT_CONTACT: {
      ...KLANT_CONTACT,
      content: {
        ...KLANT_CONTACT.content,
        communicatievoorkeuren: {
          ...communicatievoorkeuren,
          themaKanaalVoorkeuren: update(
            communicatievoorkeuren.themaKanaalVoorkeuren ?? []
          ),
        },
      },
    },
  });
}

export function useSetCommunicatievoorkeur(
  onCallback: (
    contactgegeven: ContactgegevenFrontend | null,
    success: boolean
  ) => void
) {
  const appState = useAppStateStore();
  return useBffApi<ContactgegevenFrontend>(
    BFFApiUrls.KLANTCONTACT_CONTACTGEGEVEN_CREATE,
    {
      fetchImmediately: false,
      sendRequest: async (url, init) => {
        return sendFormPostRequest<ContactgegevenFrontend>(url, init).then(
          (response) => {
            const created = response.content;
            if (created?.id) {
              if (created.type === 'Email') {
                updateEmailadressenState((huidige) => [
                  ...huidige.filter(
                    (adres) =>
                      adres.id !== created.id &&
                      // Opnieuw valideren maakt een nieuw record met dezelfde waarde aan.
                      !(
                        !adres.isVerified &&
                        isZelfdeEmailadres(adres.value, created.value)
                      )
                  ),
                  created,
                ]);
              } else {
                updateCommunicatievoorkeurState({
                  contactgegeven: created,
                  appState,
                });
              }
            }
            onCallback(response.content ?? null, response.status === 'OK');
            return response;
          }
        );
      },
    }
  );
}

export function useSetZaakKanaalVoorkeur(
  onCallback: (
    voorkeur: ZaakKanaalVoorkeurFrontend | null,
    success: boolean
  ) => void,
  zaakIdentificatie: string
) {
  // useBffApi bewaart isLoading en isError per cacheKey. Een eigen key per zaak voorkomt dat het opslaan van de
  // ene zaak bij alle andere zaken op de pagina als bezig of mislukt wordt getoond.
  return useBffApi<
    ZaakKanaalVoorkeurFrontend,
    ZaakKanaalVoorkeurPayloadFrontend
  >(`zaakvoorkeur-set-${zaakIdentificatie}`, {
    url: BFFApiUrls.KLANTCONTACT_ZAAKVOORKEUR_SET,
    fetchImmediately: false,
    sendRequest: async (url, init) => {
      return sendFormPostRequest<ZaakKanaalVoorkeurFrontend>(url, init).then(
        (response) => {
          const voorkeur = response.content;
          if (response.status === 'OK' && voorkeur) {
            updateZaakKanaalVoorkeurenState((huidige) => [
              ...huidige.filter(
                (v) => v.zaakIdentificatie !== voorkeur.zaakIdentificatie
              ),
              voorkeur,
            ]);
          }
          onCallback(voorkeur ?? null, response.status === 'OK');
          return response;
        }
      );
    },
  });
}

export function useVerwijderZaakKanaalVoorkeur(zaakIdentificatie: string) {
  return function handleDelete() {
    return sendFormPostRequest<null>(
      BFFApiUrls.KLANTCONTACT_ZAAKVOORKEUR_DELETE,
      { payload: { zaakIdentificatie } }
    ).then((response) => {
      if (response.status === 'OK') {
        updateZaakKanaalVoorkeurenState((huidige) =>
          huidige.filter((v) => v.zaakIdentificatie !== zaakIdentificatie)
        );
      }
      return response;
    });
  };
}

export function useSetThemaKanaalVoorkeur(
  onCallback: (response: ApiResponse<ThemaKanaalVoorkeurFrontend>) => void,
  themaId: string
) {
  // Een eigen cacheKey per thema, om dezelfde reden als bij de zaakvoorkeuren.
  return useBffApi<
    ThemaKanaalVoorkeurFrontend,
    ThemaKanaalVoorkeurPayloadFrontend
  >(`themavoorkeur-set-${themaId}`, {
    url: BFFApiUrls.KLANTCONTACT_THEMAVOORKEUR_SET,
    fetchImmediately: false,
    sendRequest: async (url, init) => {
      return sendFormPostRequest<ThemaKanaalVoorkeurFrontend>(url, init).then(
        (response) => {
          const voorkeur = response.content;
          if (response.status === 'OK' && voorkeur) {
            updateThemaKanaalVoorkeurenState((huidige) => [
              ...huidige.filter((v) => v.themaId !== voorkeur.themaId),
              voorkeur,
            ]);
          }
          onCallback(response);
          return response;
        }
      );
    },
  });
}

export function useVerwijderThemaKanaalVoorkeur(themaId: string) {
  return function handleDelete() {
    return sendFormPostRequest<null>(
      BFFApiUrls.KLANTCONTACT_THEMAVOORKEUR_DELETE,
      { payload: { themaId } }
    ).then((response) => {
      if (response.status === 'OK') {
        updateThemaKanaalVoorkeurenState((huidige) =>
          huidige.filter((v) => v.themaId !== themaId)
        );
      }
      return response;
    });
  };
}

export function useVerifyCommunicatievoorkeur(
  onCallback: (verified: boolean) => void
) {
  const appState = useAppStateStore();
  return useBffApi<
    VerifyVerificationRequestResponse,
    { type: ContactgegevenType; value: string; code: string }
  >(BFFApiUrls.KLANTCONTACT_CONTACTGEGEVEN_VERIFY, {
    fetchImmediately: false,
    sendRequest: async (url, init) => {
      return sendFormPostRequest<VerifyVerificationRequestResponse>(
        url,
        init
      ).then((response) => {
        const success = response.content?.verified ?? false;
        if (success && init?.payload) {
          const dateModified = new Date().toISOString();
          const dateModifiedFormatted = new Date().toLocaleDateString('nl-NL', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          });

          const waarde = init.payload.value ?? null;
          const { KLANT_CONTACT } = useAppStateStore.getState();
          const communicatievoorkeuren =
            KLANT_CONTACT.content?.communicatievoorkeuren;
          const isBekendEmailadres =
            init.payload.type === 'Email' &&
            getEmailadressen(
              communicatievoorkeuren?.standaardContactgegevens ?? null,
              communicatievoorkeuren?.emailadressen
            ).some((adres) => isZelfdeEmailadres(adres.value, waarde));

          if (isBekendEmailadres) {
            // Alleen het adres dat net is gevalideerd, niet de andere adressen van de klant.
            updateEmailadressenState((huidige) =>
              huidige.map((adres) =>
                isZelfdeEmailadres(adres.value, waarde)
                  ? {
                      ...adres,
                      isVerified: true,
                      dateModified,
                      dateModifiedFormatted,
                    }
                  : adres
              )
            );
          } else {
            updateCommunicatievoorkeurState({
              contactgegeven: {
                type: init.payload.type,
                isVerified: true,
                dateModified,
                dateModifiedFormatted,
              },
              appState,
            });
          }
        }
        onCallback(success);
        return response;
      });
    },
  });
}

export function useCommunicatieVoorkeurVerwijderen(
  contactgegeven: ContactgegevenFrontend
) {
  const appState = useAppStateStore();
  return function handleDelete() {
    return sendFormPostRequest<ContactgegevenFrontend>(
      BFFApiUrls.KLANTCONTACT_CONTACTGEGEVEN_DELETE,
      {
        payload: {
          id: contactgegeven.id,
        },
      }
    ).then((response) => {
      if (response.status === 'OK') {
        if (contactgegeven.type === 'Email') {
          updateEmailadressenState((huidige) =>
            huidige.filter((adres) => adres.id !== contactgegeven.id)
          );
        } else {
          updateCommunicatievoorkeurState({
            contactgegeven: {
              type: contactgegeven.type,
              value: null,
              id: null,
              dateModified: null,
              dateModifiedFormatted: null,
              isVerified: false,
            },
            appState,
          });
        }
      }
      return response;
    });
  };
}

export function useCommunicatieVoorkeurInstellen() {
  const params = useParams<{
    contactgegeven: ContactgegevenType;
    action: InstelAction;
    id?: string;
  }>();
  return {
    title: `${params.action ? capitalizeFirstLetter(params.action) : 'Instellen'} ${params.contactgegeven ? lowercaseFirstLetter(ContactgegevenByTypeLabels[params.contactgegeven] ?? '') : 'contactgegeven'}`,
    routeConfig: themaConfig.detailPageContactgegevenInstellen.route,
    contactgegevenType: params.contactgegeven,
    contactgegevenId: params.id,
  };
}
