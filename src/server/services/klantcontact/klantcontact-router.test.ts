import type { Request, Response, Router } from 'express';

import type * as serviceConfig from './klantcontact-service-config.ts';
import { routes } from './klantcontact-service-config.ts';
import { RequestMock, ResponseMock } from '../../../testing/utils.ts';

// De handlers doen hier niet ter zake: we testen alleen welke routes bereikbaar zijn.
vi.mock('./klantcontact-route-handlers.ts', () => {
  const respondWith = (handler: string) => (_req: Request, res: Response) => {
    res.status(200).send({ handler });
  };

  return {
    handleVerifyContactgegeven: respondWith('verify'),
    handleCreateContactgegeven: respondWith('create'),
    handleDeleteContactgegeven: respondWith('delete'),
    handleSetZaakKanaalVoorkeur: respondWith('zaakvoorkeur-set'),
    handleDeleteZaakKanaalVoorkeur: respondWith('zaakvoorkeur-delete'),
    handleSetThemaKanaalVoorkeur: respondWith('themavoorkeur-set'),
    handleDeleteThemaKanaalVoorkeur: respondWith('themavoorkeur-delete'),
  };
});

async function importRouter({
  zaakvoorkeuren,
  themavoorkeuren = false,
}: {
  zaakvoorkeuren: boolean;
  themavoorkeuren?: boolean;
}) {
  vi.resetModules();
  vi.doMock('./klantcontact-service-config.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof serviceConfig>();

    return {
      ...actual,
      featureToggle: {
        ...actual.featureToggle,
        zaakvoorkeuren,
        themavoorkeuren,
      },
    };
  });

  const { klantcontactRouter } = await import('./klantcontact-router.ts');

  return klantcontactRouter.protected;
}

// Doorloop de echte router inclusief feature toggles zonder een TCP-poort te openen.
function postToRouter(router: Router, path: string) {
  const req = RequestMock.new().setUrl(path).get();
  req.method = 'POST';
  req.headers = {};
  const res = ResponseMock.new();

  return new Promise<unknown>((resolve, reject) => {
    res.send.mockImplementationOnce(resolve);
    router(req, res, (error) => (error ? reject(error) : resolve(null)));
  });
}

describe('klantcontact-router', () => {
  describe('met de toggle KLANT_CONTACT.zaakvoorkeuren aan', () => {
    test.each([
      { route: routes.ZAAKVOORKEUR_SET, handler: 'zaakvoorkeur-set' },
      { route: routes.ZAAKVOORKEUR_DELETE, handler: 'zaakvoorkeur-delete' },
    ])('$route is bereikbaar', async ({ route, handler }) => {
      const router = await importRouter({ zaakvoorkeuren: true });

      const response = await postToRouter(router, route);

      expect(response).toEqual({ handler });
    });
  });

  describe('met beide toggles uit', () => {
    test.each([
      routes.ZAAKVOORKEUR_SET,
      routes.ZAAKVOORKEUR_DELETE,
      routes.THEMAVOORKEUR_SET,
      routes.THEMAVOORKEUR_DELETE,
    ])('%s is niet bereikbaar', async (route) => {
      const router = await importRouter({ zaakvoorkeuren: false });

      const response = await postToRouter(router, route);

      expect(response).toBeNull();
    });

    test('de bestaande contactgegeven-routes blijven bereikbaar', async () => {
      const router = await importRouter({ zaakvoorkeuren: false });

      const response = await postToRouter(router, routes.CONTACTGEGEVEN_CREATE);

      expect(response).toEqual({ handler: 'create' });
    });
  });

  describe('met alleen de toggle KLANT_CONTACT.themavoorkeuren aan', () => {
    test.each([
      { route: routes.THEMAVOORKEUR_SET, handler: 'themavoorkeur-set' },
      { route: routes.THEMAVOORKEUR_DELETE, handler: 'themavoorkeur-delete' },
    ])('$route is bereikbaar', async ({ route, handler }) => {
      const router = await importRouter({
        zaakvoorkeuren: false,
        themavoorkeuren: true,
      });

      const response = await postToRouter(router, route);

      expect(response).toEqual({ handler });
    });

    test.each([routes.ZAAKVOORKEUR_SET, routes.ZAAKVOORKEUR_DELETE])(
      '%s is niet bereikbaar',
      async (route) => {
        const router = await importRouter({
          zaakvoorkeuren: false,
          themavoorkeuren: true,
        });

        expect(await postToRouter(router, route)).toBeNull();
      }
    );
  });
});
