/**
 * The render service's paths on draftably.dev. The site Worker forwards these, and the site's
 * router leaves links to them to the browser.
 */
export const SERVICE_PATH =
  /^\/(api(\/|$)|mcp$|authorize$|oauth\/|\.well-known\/oauth-|login$|logout$|auth\/|account(\/|$))/;
