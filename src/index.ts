#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { AllRatesTodayClient, AllRatesTodayError } from './client.js';
import { VERSION } from './version.js';

const CCY_DESC =
  "ISO 4217 currency code, 3 letters, case-insensitive (e.g. 'USD', 'EUR', 'GBP', 'JPY'). For a source/target pair, the returned rate is how much 1 unit of source is worth in target. Fiat only — no crypto, no commodities. Call list_currencies if unsure whether a code is supported.";

const ccy = z
  .string()
  .regex(/^[A-Za-z]{3}$/, 'must be a 3-letter ISO 4217 currency code')
  .describe(CCY_DESC);

const ccyList = z
  .string()
  .regex(
    /^[A-Za-z]{3}(,[A-Za-z]{3})*$/,
    'must be one or more 3-letter ISO 4217 codes, comma-separated, no spaces',
  )
  .describe(
    "One or more ISO 4217 codes, comma-separated, no spaces, case-insensitive. Examples: 'EUR' (single) or 'EUR,GBP,JPY' (multi). Each target becomes a separate row in the response.",
  );

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

function ok(structured: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  };
}

function fail(err: unknown) {
  const message =
    err instanceof AllRatesTodayError
      ? `AllRatesToday error${err.status ? ` (${err.status})` : ''}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

async function main() {
  const apiKey = process.env.ALLRATES_API_KEY;

  // No key is NOT a fatal error. get_exchange_rate falls back to the open,
  // edge-cached ECB reference table and list_currencies is already keyless, so
  // the server is useful the moment it is installed; the metered tools explain
  // how to get a free key when they are called. Exiting here instead would
  // break the whole MCP config in the host client.
  if (!apiKey) {
    console.error(
      [
        '',
        '  AllRatesToday MCP — running in KEYLESS mode.',
        '',
        '  Available now, no key needed:',
        '    • get_exchange_rate  — official central-bank rate (ECB, else the issuing bank)',
        '    • list_currencies    — all supported currency codes',
        '    • list_central_banks — 120+ central banks and 50+ tax authorities we carry',
        '    • get_official_rates — latest official table (or one pair) from any of them',
        '    • get_reference_rate — Daily Reference Rate, one fixed table per business day (16:00 London)',
        '    • request_trial_key  — self-issue a 100-call, 7-day key without an account',
        '',
        '  Needs a free API key (real-time mid-market rates for 160+ currencies,',
        '  multi-target lookups and commercial bank board rates). Historical series and point-in-time lookups need the Medium plan or higher:',
        '    1. https://allratestoday.com/register — free tier, no card, under a minute',
        '    2. Add to this server\'s MCP config:  "env": { "ALLRATES_API_KEY": "art_live_..." }',
        '',
      ].join('\n'),
    );
  }

  const client = new AllRatesTodayClient({
    apiKey,
    baseUrl: process.env.ALLRATES_BASE_URL,
  });

  const server = new McpServer({ name: 'allratestoday-mcp', version: VERSION });

  server.registerTool(
    'get_exchange_rate',
    {
      title: 'Get live exchange rate',
      description:
        "Use this when the user asks 'what is X in Y?', 'convert X to Y', 'current rate of EUR/USD', or any single fiat-to-fiat live exchange rate question. Returns the latest mid-market rate as a JSON object like { rate: 0.9234, source } meaning 1 source = 0.9234 target. Without an API key it answers from an official central-bank table instead (ECB first, else the bank that issues one of the two currencies) and says so in `note` — relay the `rate_date`; pairs no single bank publishes (or inverts) need a key. Does NOT support cryptocurrencies, commodities, or arithmetic on amounts. For multiple targets in one call use get_rates_authenticated; for a past date or fixed lookback (7d/30d/1y) use get_historical_rates.",
      inputSchema: { source: ccy, target: ccy },
      outputSchema: {
        rate: z.number().describe('How much 1 unit of source is worth in target'),
        source: z.string().describe('Upstream data provider the rate came from'),
        // Keyless mode answers from an open central-bank table and adds the
        // bank, publication date plus a note the assistant should relay.
        bank: z.string().optional(),
        rate_date: z.string().optional(),
        derived: z.boolean().optional(),
        note: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ source, target }) => {
      try {
        return ok(await client.getRate(source.toUpperCase(), target.toUpperCase()));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_historical_rates',
    {
      title: 'Get historical rate time-series',
      description:
        "Use this for fixed-window time-series questions like 'how has EUR/USD moved this week', 'show me the last month of GBP/JPY', or 'chart 1-year history of AUD/USD'. Returns { source, target, period, data: [{ date, rate, timestamp }, ...] } — sampling is fixed per period (1d=hourly, 7d/30d=daily, 1y=weekly) and the window always ends NOW. Needs an API key on the Medium plan or higher; free and trial keys get a 403. For a specific past datetime use get_rates_authenticated with `time`. For a single live rate use get_exchange_rate.",
      inputSchema: {
        source: ccy,
        target: ccy,
        period: z
          .enum(['1d', '7d', '30d', '1y'])
          .default('7d')
          .describe(
            "Lookback window ending NOW. '1d' returns ~24 hourly points, '7d' returns 7 daily points, '30d' returns 30 daily points, '1y' returns ~52 weekly points. Defaults to '7d' if omitted.",
          ),
      },
      outputSchema: {
        source: z.string(),
        target: z.string(),
        period: z.string(),
        source_api: z.string().optional().describe('Upstream data provider'),
        data: z.array(
          z.object({
            date: z.string(),
            rate: z.number(),
            timestamp: z.number(),
          }),
        ),
      },
      annotations: READ_ONLY,
    },
    async ({ source, target, period }) => {
      try {
        return ok(
          await client.getHistoricalRates(source.toUpperCase(), target.toUpperCase(), period),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_rates_authenticated',
    {
      title: 'Get multi-target or point-in-time rates',
      description:
        "Use this for (a) one source against multiple targets in a single call ('USD vs EUR, GBP, JPY'), or (b) the rate at a specific past datetime ('EUR/USD at 2025-03-14T12:00Z'), optionally bucketed by hour/day/week/month. Returns { rates: [{ rate, source, target, time }, ...] } — one row per target × time bucket. Multi-target latest rates work on any key; a past datetime (`time`) needs the Medium plan or higher. For a single live pair use get_exchange_rate. For fixed lookback windows (1d/7d/30d/1y ending now) use get_historical_rates.",
      inputSchema: {
        source: ccy,
        target: ccyList,
        time: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe(
            "Single point-in-time ISO 8601 UTC timestamp (e.g. '2025-03-14T12:00:00Z'). Omit for the latest rate.",
          ),
        group: z
          .enum(['hour', 'day', 'week', 'month'])
          .optional()
          .describe(
            "Aggregation bucket: 'hour', 'day', 'week', or 'month'. Useful when time is omitted to return rolling averages. Omit for raw single-point output.",
          ),
      },
      outputSchema: {
        rates: z.array(
          z.object({
            rate: z.number(),
            source: z.string(),
            target: z.string(),
            time: z.string(),
          }),
        ),
      },
      annotations: READ_ONLY,
    },
    async ({ source, target, time, group }) => {
      try {
        const rates = await client.getAuthenticatedRates({
          source: source.toUpperCase(),
          target: target.toUpperCase(),
          time,
          group,
        });
        return ok({ rates });
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'list_currencies',
    {
      title: 'List supported currencies',
      description:
        "Call this BEFORE other tools when you are unsure whether a currency code is supported, or when the user asks 'what currencies do you support?', 'is X a valid currency?', or 'what is the symbol for X?'. Returns { currencies: [{ code: 'USD', name: 'US Dollar', symbol: '$' }, ...], count } covering 160+ ISO 4217 fiat currencies. Does NOT include cryptocurrencies. Cheap to call (cached 24h upstream) — use it to validate user input and prevent downstream errors in get_exchange_rate / get_rates_authenticated / get_historical_rates.",
      inputSchema: {},
      outputSchema: {
        currencies: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            symbol: z.string(),
          }),
        ),
        count: z.number(),
      },
      annotations: READ_ONLY,
    },
    async () => {
      try {
        return ok(await client.listSymbols());
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'list_central_banks',
    {
      title: 'List covered central banks & tax authorities',
      description:
        "Call this FIRST when you need a bank code, or for 'which central banks do you cover?' / 'do you have rates from X?'. Returns every covered source — 120+ central banks and 50+ tax authorities (HMRC, US Treasury, Swiss BAZG, India CBIC, Peru SUNAT) — with `code` (what get_official_rates takes as `bank`), name, latest publication date and whether it is behind schedule. No API key needed.",
      inputSchema: {},
      outputSchema: {
        sources: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            latest: z.string().nullable(),
            stale: z.boolean().optional(),
          }).passthrough(),
        ),
        stale_count: z.number(),
        checked_at: z.string(),
      },
      annotations: READ_ONLY,
    },
    async () => {
      try {
        return ok(await client.listCentralBanks());
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_official_rates',
    {
      title: "Get a bank's official published rates",
      description:
        "OFFICIAL rates a named institution published — 'what is the ECB rate for USD?', 'Bank of Japan rate today', 'HMRC rate for invoicing'. These are the fixed, citable rates for compliance, tax, customs and accounting — NOT live market rates (use get_exchange_rate for those). Omit `date` for the newest published table (no API key needed); give `date` (API key, Medium plan or higher) for the table in force that day — weekends/holidays roll back to the last published date and the response's `rate_date` says which. Omit source/target for the full table; give both for one pair — cross-computed inside the bank's own table when not directly published, flagged `derived`. Always cite the returned `rate_date`.",
      inputSchema: {
        bank: z
          .string()
          .regex(/^[A-Za-z0-9_-]{2,20}$/)
          .describe("Source code from list_central_banks, e.g. 'ecb', 'fed', 'boe', 'rbi', 'hmrc'. Case-insensitive."),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Optional YYYY-MM-DD. Omit for the latest table.'),
        source: ccy.optional().describe('Optional. With target, narrows to one pair.'),
        target: ccy.optional().describe('Optional. With source, narrows to one pair.'),
      },
      outputSchema: {
        bank: z.string(),
        rate_date: z.string().describe('Publication date of the table — cite this, not today'),
        // Full table (no pair given)
        rates: z
          .array(z.object({ base: z.string(), quote: z.string(), type: z.string(), value: z.number() }))
          .optional(),
        // One pair (source + target given)
        source: z.string().optional(),
        target: z.string().optional(),
        rate: z.number().optional(),
        rate_type: z.string().optional(),
        derived: z.boolean().optional().describe('True when cross-computed inside the bank table'),
        stale: z.boolean().optional().describe('True when the institution is behind its publication schedule'),
        attribution: z.object({ source: z.string(), url: z.string(), terms: z.string() }).passthrough().optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ bank, date, source, target }) => {
      try {
        return ok(await client.getOfficialRates(bank, { date, source, target }));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_reference_rate',
    {
      title: 'Get the Daily Reference Rate (16:00 London)',
      description:
        "AllRatesToday's once-a-day, never-revised mid-market rate: the per-currency median of samples in a five-minute window centred on 16:00 London, published each business day. Use it when the user needs ONE reproducible rate per day — index levels, return series, research datasets, month-end reports — rather than a live quote (get_exchange_rate) or an institution's official rate (get_official_rates). Omit source/target for the whole table; give both for one pair (crossed via USD, flagged `derived`). Omit `date` for the latest table (no key needed); give `date` (API key, Medium plan or higher) for a past business day. Not the WM/Refinitiv fix and not a registered benchmark — relay the disclaimer and the `rate_date`.",
      inputSchema: {
        source: ccy.optional().describe('Optional. With target, narrows to one pair.'),
        target: ccy.optional().describe('Optional. With source, narrows to one pair.'),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Optional past business day, YYYY-MM-DD (API key, Medium plan or higher). Omit for the latest table.'),
      },
      outputSchema: {
        rate_date: z.string().describe('Business day the table was fixed on — cite this'),
        base: z.string().optional(),
        time: z.string().optional().describe('Fixing time, e.g. 16:00 Europe/London'),
        rates: z.record(z.string(), z.unknown()).optional().describe('Full table keyed by currency code'),
        source: z.string().optional(),
        target: z.string().optional(),
        rate: z.number().optional(),
        derived: z.boolean().optional(),
        method: z.string().optional(),
        disclaimer: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ source, target, date }) => {
      try {
        return ok(await client.getReferenceRate({ source, target, date }));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_bank_rates',
    {
      title: 'Commercial bank buy/sell board rates',
      description:
        "Retail buy and sell rates a commercial bank displays on its own website (e.g. SBI's TT buying rate, an Emirates NBD or HSBC Hong Kong board), read hourly. Use for 'what rate does bank X give for USD today?', remittance comparisons between banks in one country, or rules that name a bank's card rate (India Income-tax Rule 115 uses SBI's TT buying rate). These are bank prices, NOT official or mid-market rates: for those use get_official_rates or get_exchange_rate. Give `country` alone for every covered bank there, or add `bank` for one board; `ccy` narrows one bank to a currency and `date` returns the stored board for a past day. Covers 1,200+ commercial banks in 120+ countries (ae, lk, in, pk, bd, np, vn, id, ph, am, az, ge, kz, tw, jp, kr, hk, cn, au, cz, pl, hu, tr, eg, za, ke, us); codes are listed at https://allratestoday.com/bank-exchange-rate-api/. Requires ALLRATES_API_KEY (the free key works).",
      inputSchema: {
        country: z.string().regex(/^[A-Za-z]{2}$/, 'two-letter country code').describe("Two-letter country code, e.g. 'in', 'ae', 'hk'."),
        bank: z.string().regex(/^[A-Za-z0-9_-]{2,20}$/).optional().describe("Bank code within the country, e.g. 'sbi', 'fab', 'hsbchk'. Omit for every covered bank."),
        ccy: z.string().regex(/^[A-Za-z]{3}$/).optional().describe("Narrow one bank's board to a single currency, e.g. 'USD'. Needs `bank`."),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Stored board for a past day, YYYY-MM-DD (kept about 400 days). Needs `bank`.'),
      },
      outputSchema: {
        country: z.string(),
        quote_ccy: z.string().describe('Home currency every rate is quoted in'),
        banks: z.array(z.object({ bank: z.string(), name: z.string() }).passthrough()).optional().describe('Every covered bank (country call)'),
        bank: z.string().optional(),
        name: z.string().optional(),
        bank_updated_at: z.string().nullable().optional().describe("The bank's own last-updated stamp"),
        basis: z.string().nullable().optional().describe('Which board this is, e.g. Telegraphic transfer'),
        captured_at: z.string().optional(),
        rates: z.array(z.object({ ccy: z.string(), buy: z.number(), sell: z.number() }).passthrough()).optional().describe('One bank: its board'),
        ccy: z.string().optional(),
        buy: z.number().optional().describe('One currency: what the bank pays per unit'),
        sell: z.number().optional().describe('One currency: what the bank charges per unit'),
        snapshot_date: z.string().optional(),
        disclaimer: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ country, bank, ccy, date }) => {
      try {
        return ok(await client.getBankRates({ country, bank, ccy, date }));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'request_trial_key',
    {
      title: 'Request a trial API key',
      description:
        'Self-issue an AllRatesToday API key with 100 lifetime calls, valid 7 days, with no account and no email. Use it when another tool answered "needs an API key" and the user wants real-time rates or history right now. The key is adopted by this server for the rest of the session and returned once — tell the user to put it in the MCP config as ALLRATES_API_KEY to keep it. Capped at 3 keys per IP per day. For a lasting key, register at https://allratestoday.com/register (free) or see https://allratestoday.com/pricing.',
      inputSchema: {
        agent: z.string().max(80).optional().describe('Optional: the agent or product requesting the key.'),
        purpose: z.string().max(200).optional().describe('Optional: one line on what the rates are for.'),
      },
      outputSchema: {
        key: z.string().optional(),
        calls: z.number().optional(),
        expires_at: z.string().optional(),
        adopted: z.boolean().describe('True when this server switched to the new key'),
        note: z.string(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ agent, purpose }) => {
      try {
        return ok(await client.requestTrialKey({ agent, purpose }));
      } catch (err) {
        return fail(err);
      }
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
