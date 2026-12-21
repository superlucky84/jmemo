import express from "express";

function asyncRoute(handler) {
  return async function wrapped(req, res, next) {
    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };
}

export function createJpwRouter(options = {}) {
  const { vaultService, requireAuth = (_req, _res, next) => next() } = options;

  if (!vaultService) {
    throw new Error("vaultService is required for createJpwRouter");
  }

  const router = express.Router();

  // Protect both read and write operations when auth is enabled
  router.use(requireAuth);

  router.get(
    "/read",
    asyncRoute(async (req, res) => {
      const items = await vaultService.listEntries({
        searchString: req.query.searchString
      });
      res.json(items);
    })
  );

  router.post(
    "/create",
    asyncRoute(async (req, res) => {
      const created = await vaultService.createEntry({
        service: req.body?.service,
        category: req.body?.category,
        url: req.body?.url,
        username: req.body?.username,
        encryptedPassword: req.body?.encryptedPassword,
        memo: req.body?.memo,
        favorite: req.body?.favorite
      });
      res.json(created);
    })
  );

  router.post(
    "/import",
    asyncRoute(async (req, res) => {
      const created = await vaultService.bulkCreateEntries(req.body?.entries);
      res.json({
        importedCount: created.length,
        items: created
      });
    })
  );

  router.post(
    "/update",
    asyncRoute(async (req, res) => {
      const updated = await vaultService.updateEntry({
        id: req.body?.id,
        service: req.body?.service,
        category: req.body?.category,
        url: req.body?.url,
        username: req.body?.username,
        encryptedPassword: req.body?.encryptedPassword,
        memo: req.body?.memo,
        favorite: req.body?.favorite
      });
      res.json(updated);
    })
  );

  router.post(
    "/delete",
    asyncRoute(async (req, res) => {
      const response = await vaultService.deleteEntry(req.body?.id);
      res.json(response);
    })
  );

  return router;
}
