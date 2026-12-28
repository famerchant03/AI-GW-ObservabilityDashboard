# How cost is calculated

Cost always comes from your **AI Gateway logs** first. A price table is an optional extra.

## Source of truth: gateway-reported cost

Each request span in Log Analytics carries `azure.ai_gateway.client.token.cost`, priced by the gateway from the Microsoft model catalogue. The dashboard sums it per request, user, group, model, API key and policy. Dashboard totals therefore match what the gateway itself calculated.

## Cost modes (`COST_FALLBACK`)

| Value | Behaviour | Use when |
|---|---|---|
| `gateway` (default) | Only gateway-reported cost is used. A request the gateway did not cost (for example a model missing from the catalogue) shows cost 0 and source `none`. | Normal operation. Your numbers equal the gateway's. |
| `estimate` | Gateway cost is used when present; when it is missing, cost is estimated from token counts using the price table (see below) and marked `estimated`. | Models or contracts not covered by the gateway catalogue, or negotiated rates. |

Set it as an app setting (`COST_FALLBACK=estimate`) or in `.env` locally. Restart the app to apply.

### Mixing gateway prices and your own prices

The choice is made per request, automatically:

1. If the gateway logged a cost for the request, that cost is used (`gateway`).
2. If it did not, the cost is estimated from your price table (`estimated`).

So you get a mix by model without configuring anything per model:

| Model | Gateway logs a cost? | Cost used |
|---|---|---|
| Model A (known to the gateway catalogue) | Yes | Gateway cost |
| Model B (custom or not in the catalogue) | No | Your price from Settings > Cost fallback prices |

To use this: set `COST_FALLBACK=estimate`, then enter prices only for the models the gateway does not price. Settings lists models "seen in logs but priced by default" so you can spot them. Models you leave out use the `default` price.

Current limits:
- You cannot force your own price for a model that the gateway already prices. The gateway cost always wins when present.
- You cannot turn estimation on for one model only. `COST_FALLBACK` is a single switch; in `gateway` mode no model is estimated.

## Optional price table

Only used in `estimate` mode, and for the token-type split on the Cost page (input, output, cache read, cache write), where the table supplies just the ratio and the total still equals the gateway cost.

- Edit it in the app: **Settings > Cost fallback prices** (stored in `DATA_DIR`, survives redeploys).
- Shipped defaults: `server/config/pricing.json` (USD per 1M tokens, placeholders: set your own).
- Models seen in logs but not in the table use the `default` price and are flagged in Settings.

## Where cost appears

Overview and Cost pages, Users, Groups, Requests, Policy usage (spend versus policy limit), My usage (a user's own spend) and exported PDF/CSV reports. Every request carries a cost source (`gateway`, `estimated`, `none`): the Request explorer shows a tick for gateway-reported cost and a tooltip for the source, and "Cost source" is a grouping option in Reports. `/api/health` reports the active mode as `costMode` (`gateway-only` or `gateway+estimate`).
