import { addDays, validDate } from "./dates";
import { summarize } from "./ledger";
import {
  displayName,
  type Employer,
  type Transaction,
  type Lang,
} from "./types";
import { formatINR } from "./money";
import type { LedgerQuery } from "../nlu/queries";

export function queryLedger(
  txs: Transaction[],
  employers: Employer[],
  query: LedgerQuery,
  today: string,
  lang: Lang,
) {
  const to = query.to ?? today,
    from = query.from;
  if (!validDate(to) || to > today || (from && (!validDate(from) || from > to)))
    throw new Error("Invalid query range");
  const selected = query.employerIds
    ? employers.filter((e) => query.employerIds!.includes(e.id))
    : employers;
  if (query.employerIds?.some((id) => !employers.some((e) => e.id === id)))
    throw new Error("Unknown query employer");
  const rows = selected.map((e) => {
    const period = summarize(txs, { employerId: e.id, from, to });
    const closing = summarize(txs, { employerId: e.id, to });
    return {
      employerId: e.id,
      name: displayName(e),
      valuePaise:
        query.metric === "received"
          ? period.receivedPaise
          : query.metric === "earned"
            ? period.earnedPaise
            : closing.balancePaise,
      earnedPaise: period.earnedPaise,
      receivedPaise: period.receivedPaise,
      openingPaise: from
        ? summarize(txs, { employerId: e.id, to: addDays(from, -1) })
            .balancePaise
        : 0,
    };
  });
  const total = rows.reduce(
    (sum, row) =>
      sum +
      (query.metric === "balance"
        ? Math.max(0, row.valuePaise)
        : row.valuePaise),
    0,
  );
  if (!Number.isSafeInteger(total))
    throw new Error("Query exceeds safe money range");
  const labels = {
    "en-IN": {
      balance: "To collect",
      received: "Received",
      earned: "Earned",
      asof: "As of",
      period: "Period",
      advance: "advance",
      more: "More employers are shown below.",
    },
    "te-IN": {
      balance: "రావాల్సిన మొత్తం",
      received: "అందుకున్నది",
      earned: "సంపాదించినది",
      asof: "నాటికి",
      period: "కాలం",
      advance: "అడ్వాన్స్",
      more: "మిగిలిన యజమానులు కింద చూపబడ్డారు.",
    },
    "hi-IN": {
      balance: "लेना बाकी",
      received: "मिले",
      earned: "कमाई",
      asof: "तक",
      period: "अवधि",
      advance: "अग्रिम",
      more: "बाकी मालिक नीचे दिखाए गए हैं।",
    },
  }[lang];
  const scope = from
    ? `${labels.period}: ${from} – ${to}.`
    : `${labels.asof} ${to}.`;
  const amounts = rows
    .slice(0, 8)
    .map(
      (row) =>
        `${row.name}: ${formatINR(query.metric === "balance" ? Math.abs(row.valuePaise) : row.valuePaise)}${query.metric === "balance" && row.valuePaise < 0 ? ` ${labels.advance}` : ""}`,
    )
    .join("; ");
  const balanceScope =
    query.metric === "balance" && from
      ? ` ${labels.asof} ${to}. ${labels.earned}: ${formatINR(rows.reduce((n, r) => n + r.earnedPaise, 0))}; ${labels.received}: ${formatINR(rows.reduce((n, r) => n + r.receivedPaise, 0))}.`
      : "";
  return {
    metric: query.metric,
    from,
    to,
    totalPaise: total,
    rows,
    say: `${scope} ${labels[query.metric]}: ${formatINR(total)}. ${amounts}.${balanceScope}${rows.length > 8 ? ` ${labels.more}` : ""}`,
  };
}
