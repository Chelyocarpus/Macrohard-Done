// A stand-in for github.com, for the sync tests only. Supabase Auth's real GitHub provider talks to it, because the local
// stack sets the provider's address to it (e2e/stack/supabase/config.jsonc). It answers the four addresses that provider
// uses. The person's GitHub name and email are typed into its page by the test, so tests share no state.
//
// It is stricter than it needs to be on purpose: a wrong client id or secret, a return address that is not Supabase's, or a
// code used twice is refused, as GitHub would.
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

export const CLIENT = { id: 'e2e-client-id', secret: 'e2e-client-secret' };

const escape = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const page = (state) => `<!doctype html><title>GitHub stand-in</title><h1>Authorize Macrohard Done</h1>
<form action="/decide" method="get">
<input type="hidden" name="state" value="${escape(state)}">
<label>Username <input name="login"></label> <label>Email <input name="email"></label>
<label><input type="checkbox" name="verified" value="yes" checked> Email is verified</label>
<button name="answer" value="authorize">Authorize</button> <button name="answer" value="cancel">Cancel</button>
</form>`;

/** GitHub gives every user a fixed number; the same name must always get the same one */
const userId = (login) => createHash('sha256').update(login).digest().readUInt32BE(0) % 2_000_000_000;

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) throw new Error('body too large');
  }
  return new URLSearchParams(body);
}

/** Starts the stand-in. `callback` is the only return address it accepts. Resolves once it listens, rejects when the port is taken. */
export function startFakeGitHub({ port, callback }) {
  const codes = new Map(); // one-time code -> person
  const tokens = new Map(); // access token -> person

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, `http://localhost:${port}`);
    const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
    const html = (status, text) => { response.writeHead(status, { 'content-type': 'text/html' }); response.end(text); };
    try {
      if (url.pathname === '/login/oauth/authorize') {
        if (url.searchParams.get('client_id') !== CLIENT.id) return html(404, 'Unknown client id');
        if (url.searchParams.get('redirect_uri') !== callback) return html(400, 'The redirect_uri is not associated with this application');
        return html(200, page(url.searchParams.get('state')));
      }
      if (url.pathname === '/decide') {
        const back = new URL(callback);
        back.searchParams.set('state', url.searchParams.get('state') ?? '');
        if (url.searchParams.get('answer') === 'authorize') {
          const code = randomUUID();
          codes.set(code, { login: url.searchParams.get('login'), email: url.searchParams.get('email'), verified: url.searchParams.get('verified') === 'yes' });
          back.searchParams.set('code', code);
        } else {
          back.searchParams.set('error', 'access_denied');
          back.searchParams.set('error_description', 'The user has denied your application access.');
        }
        response.writeHead(302, { location: back.toString() });
        return response.end();
      }
      if (url.pathname === '/login/oauth/access_token' && request.method === 'POST') {
        const body = await readBody(request);
        const [basicId, basicSecret] = Buffer.from((request.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':');
        const person = codes.get(body.get('code'));
        if ((body.get('client_id') ?? basicId) !== CLIENT.id || (body.get('client_secret') ?? basicSecret) !== CLIENT.secret) return json(401, { error: 'incorrect_client_credentials' });
        if (!person) return json(400, { error: 'bad_verification_code' });
        codes.delete(body.get('code'));
        const token = randomUUID();
        tokens.set(token, person);
        return json(200, { access_token: token, token_type: 'bearer', scope: 'user:email' });
      }
      const person = tokens.get((request.headers.authorization ?? '').replace(/^Bearer /i, ''));
      if (url.pathname.startsWith('/api/v3/') && !person) return json(401, { message: 'Bad credentials' });
      if (url.pathname === '/api/v3/user') return json(200, { id: userId(person.login), login: person.login, name: person.login, email: person.email, avatar_url: '' });
      if (url.pathname === '/api/v3/user/emails') return json(200, [{ email: person.email, primary: true, verified: person.verified }]);
      return json(404, { message: 'Not Found' });
    } catch (error) {
      console.error('GitHub stand-in:', error);
      return json(500, { message: 'Internal error' });
    }
  });

  // Docker Desktop (Windows, Mac) forwards host.docker.internal to this computer's own loopback address, so nothing on the
  // network can reach the stand-in. On Linux the container comes in over Docker's bridge, which loopback does not answer.
  const host = process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1';
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }) }));
  });
}
