import { createResource, For, Show } from 'solid-js';
import { encodeSource } from '../../src/lib/render-url';
import { CopyCommand } from './CopyCommand';
import { A } from '@solidjs/router';

export const SITE = 'https://draftably.dev';
/** The render service's images, short links and REST API. `/mcp` and `/account` sit at the root. */
export const API = `${SITE}/api`;
export const MCP_ADD = `claude mcp add --transport http draftably ${SITE}/mcp --header "Authorization: Bearer dft_..."`;

const SAMPLE = `node web "Web app"
node api "API"
node db "Postgres"
node cache "Cache"
edge call web -> api "HTTPS"
edge store api -> db
edge hit api -> cache`;

const REST = `curl ${API}/v1/render -H "Authorization: Bearer dft_..." -d '{"code": "node a\\nnode b\\nedge e a -> b", "format": "svg"}'`;

const TIERS: [string, string, string][] = [
  ['CLI, packages and editor', 'Run on your machine, no account', 'Free'],
  ['Image URL, no key', '60 new drawings a minute per address', 'Free'],
  ['Free account', '1,000 credits a month', 'Free'],
  ['Small pack', '25,000 credits, on sale soon', '$5'],
  ['Large pack', '150,000 credits, on sale soon', '$25'],
];

/** The hosted render service: image URLs, MCP and the REST API, and what they cost. */
export function Hosted() {
  // The sample's real URL; the image below it is the live service drawing that URL.
  const [url] = createResource(async () => `${API}/svg/${await encodeSource(SAMPLE)}`);
  return (
    <section class="hosted" id="api">
      <div class="section-head">
        <h2>Hosted API</h2>
        <A href="/docs/hosted-render-urls">Read the API docs</A>
      </div>
      <div class="hosted-cols">
        <div>
          <h3>Image URL</h3>
          <p>
            Put it in a README or an <code>&lt;img&gt;</code> tag. Make one with{' '}
            <code>draftably url plan.draft</code>.
          </p>
          <pre class="hosted-code hosted-url">
            <code>{url() ?? `${API}/svg/…`}</code>
          </pre>
          <div class="hosted-shot">
            <Show when={url()}>
              <img
                src={url()}
                loading="lazy"
                alt="The sample URL's drawing: a web app calls an API, which uses Postgres and a cache"
              />
            </Show>
          </div>
        </div>
        <div>
          <h3>MCP server</h3>
          <p>
            Your agent draws with nothing installed.{' '}
            <A class="hosted-link" href="/docs/mcp">
              See the tools and other clients
            </A>
          </p>
          <CopyCommand text={MCP_ADD} />
          <h3 class="hosted-next">REST API</h3>
          <p>
            Render, validate or convert a diagram.{' '}
            <A class="hosted-link" href="/docs/rest-api">
              See every endpoint
            </A>
          </p>
          <pre class="hosted-code">
            <code>{REST}</code>
          </pre>
        </div>
      </div>
      <div class="hosted-pricing" id="pricing">
        <div class="section-head">
          <h3>Pricing</h3>
          <a class="button" href="/account">
            Get an API key
          </a>
        </div>
        <table class="switch-table hosted-prices">
          <thead>
            <tr>
              <th scope="col">Plan</th>
              <th scope="col">You get</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            <For each={TIERS}>
              {([plan, what, price]) => (
                <tr>
                  <th scope="row">{plan}</th>
                  <td>{what}</td>
                  <td>{price}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <p class="hosted-note">
          An SVG costs 1 credit and a PNG 2. Repeat drawings, checks and conversions are free.
          Bought credits never expire, and the monthly credits are spent first.
        </p>
      </div>
    </section>
  );
}
