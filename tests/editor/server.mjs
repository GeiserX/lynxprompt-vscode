// The server of version 5 for the editor tests, from a checkout of LynxPrompt.
// run.mjs bundles it into that checkout. The editor talks to the real API, and
// the tests do here what a person does in the browser.
import { createServer } from "node:http";
import { serve } from "@@/tests/client/serve";
import { dropDatabases } from "@@/tests/server/databases";
import { call, collection, endWorld, file, person, publicNow, world } from "@@/tests/server/world";
import { readZip, writeZip } from "@@/packages/core/src";

const rt = await world("editor");
const server = await serve();
const people = { me: await person(rt), other: await person(rt, { canPublish: true }) };
const zip = (files) => writeZip(Object.entries(files).map(([path, text]) => file(path, text)));
const must = (answer) => {
  if (answer.status >= 300) throw new Error(JSON.stringify(answer.body));
  return answer.body;
};

const can = {
  about: () => ({ url: server.url, personal: people.me.personal }),
  async approve({ id, code }) {
    const { session } = people.me;
    const { role, scope, expiresInDays } = must(await call(session, "GET", `/cli/logins/${id}`));
    must(await call(session, "POST", `/cli/logins/${id}/approve`, { json: { code: code.replace("-", ""), role, scope, expiresInDays } }));
  },
  async item({ who = "me", kind = "skill", files, name, isPublic }) {
    const owner = people[who];
    const at = isPublic ? await collection(rt, owner.id, { name: "Things" }) : owner.personal;
    let item = must(await call(owner.session, "POST", "/items", { meta: { collectionId: at, kind }, archive: zip(files) }));
    if (name) item = must(await call(owner.session, "PATCH", `/items/${item.id}`, { json: { baseUpdatedAt: item.updatedAt, name } }));
    if (isPublic) await publicNow(rt, at);
    return { id: item.id, collection: at };
  },
  async save({ id, files, deleted = [] }) {
    const { session } = people.me;
    const { version, collectionId } = must(await call(session, "GET", `/items/${id}`));
    must(await call(session, "POST", `/items/${id}/versions`, { meta: { baseVersion: version, baseCollectionId: collectionId, deleted }, archive: zip(files) }));
  },
  async read({ id }) {
    const { version, name } = must(await call(people.me.session, "GET", `/items/${id}`));
    const { bytes } = await call(people.me.session, "GET", `/items/${id}/archive`);
    return { version, name, files: Object.fromEntries(readZip(bytes, "edit").map((f) => [f.path, Buffer.from(f.data).toString()])) };
  },
  /** Cuts the connection for one method, as a network that fails does. */
  cut({ method }) {
    server.before = method ? (request) => request.method === method && Boolean(request.socket.destroy()) : null;
  },
  seen: () => server.seen.splice(0),
};

const control = createServer(async (request, response) => {
  try {
    const { does, ...more } = JSON.parse(Buffer.concat(await request.toArray()).toString());
    response.end(JSON.stringify((await can[does](more)) ?? null));
  } catch (error) {
    response.writeHead(500).end(String(error));
  }
});
control.listen(0, "127.0.0.1", () => process.send({ control: `http://127.0.0.1:${control.address().port}` }));
process.on("message", async () => {
  await server.close();
  await endWorld(rt);
  await dropDatabases();
  process.exit(0);
});
