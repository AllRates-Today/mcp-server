# AllRatesToday MCP server

Lets Claude, Cursor and other MCP clients look up exchange rates from [AllRatesToday](https://allratestoday.com): live mid-market rates for 160+ currencies, and official rates from 141 central banks and 68 tax and customs authorities.

## Set up

1. Get a [free API key](https://allratestoday.com/register).
2. Add this to your MCP client config:

```json
{
  "mcpServers": {
    "allratestoday": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "-e", "ALLRATES_API_KEY", "allratestoday/allratestoday-mcp"],
      "env": { "ALLRATES_API_KEY": "your-key" }
    }
  }
}
```

The server talks over stdin and stdout, so keep the `-i` flag. It opens no ports.

## What you can ask

- What is the USD to EUR rate right now?
- What was the latest ECB rate for the Polish zloty?
- Which rate does HMRC use for US dollars this month?

Historical rates need the Medium plan or higher.

## Tools

`get_exchange_rate`, `get_historical_rates`, `get_rates_authenticated`, `list_currencies`, `list_central_banks`, `get_official_rates`, `get_reference_rate`, `get_bank_rates`, `request_trial_key`

## Tags

- `latest`: newest release
- Version tags such as `0.8.5`: one fixed release, same number as the npm package

Both run on amd64 and arm64.

## Links

- [Docker guide](https://allratestoday.com/docs/mcp-docker/): setup for each client, testing and common problems
- [MCP server guide](https://allratestoday.com/mcp/)
- [API docs](https://allratestoday.com/docs/)
- [All official sources](https://allratestoday.com/central-bank-rates-api/institutions/)
- [Source code](https://github.com/AllRates-Today/mcp-server) (MIT)

<sub>AllRatesToday is a trading name of ALLRATESTODAY LIMITED, registered in England and Wales, company number 17660007.</sub>
