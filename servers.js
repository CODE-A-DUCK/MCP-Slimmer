export const providerCatalog = [
  {
    name: "Cloudflare Docs",
    slug: "cloudflare",
    url: "https://docs.mcp.cloudflare.com/mcp",
    favicon: "https://developers.cloudflare.com/favicon.ico",
  },
  {
    name: "OpenAI Docs",
    slug: "openai",
    url: "https://developers.openai.com/mcp",
    favicon: "https://openai.com/favicon.ico",
  },
  {
    name: "DeepWiki",
    slug: "deepwiki",
    url: "https://mcp.deepwiki.com/mcp",
  },
  {
    name: "Context7",
    slug: "context7",
    url: "https://mcp.context7.com/mcp",
    favicon: "https://context7.com/favicon.ico",
  },
  {
    name: "Stremit Dev & Security",
    slug: "stremit-dev",
    url: "https://stremit.io/mcp/dev",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit Reader & Transcripts",
    slug: "stremit-reader",
    url: "https://stremit.io/mcp/reader",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit Research",
    slug: "stremit-research",
    url: "https://stremit.io/mcp/research",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit Finance & Macro",
    slug: "stremit-finance",
    url: "https://stremit.io/mcp/finance",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit News & Trends",
    slug: "stremit-news",
    url: "https://stremit.io/mcp/news",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit Media & Culture",
    slug: "stremit-media",
    url: "https://stremit.io/mcp/media",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Stremit Geo & Places",
    slug: "stremit-geo",
    url: "https://stremit.io/mcp/geo",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "Twilio Docs",
    slug: "twilio",
    url: "https://mcp.twilio.com/docs",
    favicon: "https://www.twilio.com/favicon.ico",
  },
  {
    name: "Stremit Imagine",
    slug: "stremit-imagine",
    url: "https://stremit.io/mcp/imagine",
    favicon: "https://stremit.io/favicon.ico",
  },
  {
    name: "String Web Access",
    slug: "string",
    url: "https://mcp.usestring.ai",
  },
];

export const servers = Object.fromEntries(
  providerCatalog.map(({ name, url }) => [name, url]),
);
