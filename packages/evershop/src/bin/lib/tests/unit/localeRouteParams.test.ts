import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { Handler } from '../../../../lib/middleware/Handler.js';
import { addRoute, getRoutes } from '../../../../lib/router/Router.js';
import { addDefaultMiddlewareFuncs } from '../../addDefaultMiddlewareFuncs.js';

describe('storefront route parameters', () => {
  const app = express();
  addRoute({
    id: 'cartRecover',
    path: '/cart/recover/:token',
    method: ['GET']
  });
  addRoute({ id: 'order', path: '/orders/:uuid/items/:sku', method: ['GET'] });

  // The DB-backed locale middleware is skipped in tests. Supply its canonical
  // path while leaving the prefixed URL for Express, as in a real request.
  app.use((req, res, next) => {
    if (req.path.startsWith('/fr/')) {
      Object.assign(req, { localePath: req.path.slice(3) });
    }
    next();
  });
  addDefaultMiddlewareFuncs(app);
  Handler.addMiddleware({
    id: 'echoParams',
    region: 'pages',
    scope: 'app',
    middleware(req, res, next) {
      res.json({ params: req.params, originalUrl: req.originalUrl });
    }
  });
  for (const route of getRoutes()) {
    app.get(route.path, Handler.middleware());
  }
  app.use(Handler.middleware());

  let server: Server;
  let base: string;
  beforeAll((done) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      base = `http://127.0.0.1:${port}`;
      done();
    });
  });
  afterAll((done) => {
    server.close(done);
  });

  it.each([
    '/fr/cart/recover/abc.def?src=email',
    '/cart/recover/abc.def?src=email'
  ])('preserves the recovery token and original URL for %s', async (path) => {
    const response = await fetch(base + path);
    expect(await response.json()).toEqual({
      params: { token: 'abc.def' },
      originalUrl: path
    });
  });

  it('decodes each prefixed path parameter once', async () => {
    const response = await fetch(`${base}/fr/orders/123/items/blue%20%252F`);
    expect((await response.json()).params).toEqual({
      uuid: '123',
      sku: 'blue %2F'
    });
  });

  it('rejects malformed escapes in a prefixed parameter', async () => {
    const response = await fetch(`${base}/fr/cart/recover/%zz`);
    expect(response.status).toBe(400);
  });
});
