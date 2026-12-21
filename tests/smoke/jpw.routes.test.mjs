import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../server/app.mjs";
import { createAuthService } from "../../server/auth.mjs";
import { createMemoryNoteService } from "../../server/services/memory-note-service.mjs";
import { createMemoryVaultService } from "../../server/services/memory-vault-service.mjs";

function createTestApp(options = {}) {
  const noteService = createMemoryNoteService();
  const vaultService = createMemoryVaultService();
  const authService = createAuthService({
    password: options.authPassword ?? "vault-secret-pass"
  });

  return createApp({
    noteService,
    vaultService,
    authService
  });
}

describe("/jpw routes smoke", () => {
  it("blocks both read and write routes when AUTH_PASSWORD is enabled and unauthenticated", async () => {
    const app = createTestApp({ authPassword: "secret" });

    const readRes = await request(app).get("/jpw/read");
    expect(readRes.status).toBe(401);
    expect(readRes.body.error.code).toBe("UNAUTHORIZED");

    const createRes = await request(app).post("/jpw/create").send({
      service: "gmail",
      username: "user@example.com",
      encryptedPassword: "dummy"
    });
    expect(createRes.status).toBe(401);

    const importRes = await request(app).post("/jpw/import").send({
      entries: [{ service: "gmail" }]
    });
    expect(importRes.status).toBe(401);
  });

  it("supports full CRUD, bulk import, search, and favorite toggle after login", async () => {
    const app = createTestApp({ authPassword: "secret" });
    const agent = request.agent(app);

    const loginRes = await agent.post("/auth/login").send({ password: "secret" });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.authenticated).toBe(true);

    // Create single entry
    const createRes = await agent.post("/jpw/create").send({
      service: "gmail",
      category: "회사",
      url: "https://mail.google.com",
      username: "alice@example.com",
      encryptedPassword: "AAAAAAAAAAAAAAAAAAAAAA==",
      memo: "work email"
    });
    expect(createRes.status).toBe(200);
    expect(createRes.body.service).toBe("gmail");
    expect(createRes.body.favorite).toBe(false);
    const createdId = createRes.body._id;

    // Bulk import
    const importRes = await agent.post("/jpw/import").send({
      entries: [
        {
          service: "github",
          category: "개발",
          username: "alice-dev",
          encryptedPassword: "BBBBBBBBBBBBBBBBBBBBBB=="
        },
        {
          service: "steam",
          category: "개인",
          username: "alice-gamer",
          encryptedPassword: "CCCCCCCCCCCCCCCCCCCCCC=="
        }
      ]
    });
    expect(importRes.status).toBe(200);
    expect(importRes.body.importedCount).toBe(2);

    // Read all
    const listRes = await agent.get("/jpw/read");
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(3);

    // Search
    const searchRes = await agent.get("/jpw/read").query({ searchString: "개발 github" });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body).toHaveLength(1);
    expect(searchRes.body[0].service).toBe("github");

    // Update & toggle favorite
    const updateRes = await agent.post("/jpw/update").send({
      id: createdId,
      favorite: true,
      memo: "updated memo"
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.favorite).toBe(true);
    expect(updateRes.body.memo).toBe("updated memo");

    // Favorite appears first in list
    const sortedRes = await agent.get("/jpw/read");
    expect(sortedRes.body[0]._id).toBe(createdId);

    // Delete
    const deleteRes = await agent.post("/jpw/delete").send({ id: createdId });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body).toEqual({ result: true });

    const afterDeleteRes = await agent.get("/jpw/read");
    expect(afterDeleteRes.body).toHaveLength(2);
  });

  it("returns validation and 404 errors properly", async () => {
    const app = createTestApp({ authPassword: "" });

    const missingService = await request(app).post("/jpw/create").send({
      service: "   "
    });
    expect(missingService.status).toBe(400);
    expect(missingService.body.error.code).toBe("MISSING_REQUIRED_FIELD");

    const invalidId = await request(app).post("/jpw/delete").send({ id: "bad-id" });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe("INVALID_ID_FORMAT");

    const notFound = await request(app)
      .post("/jpw/delete")
      .send({ id: "000000000000000000000999" });
    expect(notFound.status).toBe(404);
    expect(notFound.body.error.code).toBe("VAULT_ENTRY_NOT_FOUND");
  });
});
