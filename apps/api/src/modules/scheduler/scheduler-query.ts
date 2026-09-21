export type SchedulerQueryMode = "single" | "all_terms" | "separate";

const SCHEDULER_CONCEPT_ALIASES = new Map<string, string[]>([
  ["prabowo", ["prabowo", "presiden prabowo", "prabowo subianto"]],
  ["mbg", ["mbg", "makan bergizi gratis"]],
  ["kkb", ["kkb", "kelompok kriminal bersenjata", "kelompok separatis bersenjata"]],
  ["banjir", ["banjir", "banjir rob"]],
  ["demonstrasi", ["demonstrasi", "demo"]],
  ["demo", ["demo", "demonstrasi"]],
  [
    "karhutla",
    ["karhutla", "kebakaran hutan dan lahan", "kebakaran hutan", "kebakaran lahan", "titik api"],
  ],
  ["perampasan", ["perampasan", "perampas", "merampas", "dirampas", "rampas"]],
  ["perampas", ["perampas", "perampasan", "merampas", "dirampas", "rampas"]],
  ["merampas", ["merampas", "perampasan", "perampas", "dirampas", "rampas"]],
  ["dirampas", ["dirampas", "perampasan", "perampas", "merampas", "rampas"]],
]);

const SCHEDULER_ENTITY_PHRASE_ALIASES = new Map<string, string[]>([
  ["haji isam", ["haji isam", "andi syamsuddin arsyad"]],
]);

const SCHEDULER_LOCATION_ALIASES = new Map<string, string[]>([
  ["demak", ["demak", "sayung", "karanganyar", "mranggen"]],
  ["papua", ["papua", "nduga", "yahukimo", "puncak"]],
  [
    "riau",
    ["riau", "pekanbaru", "dumai", "bengkalis", "kampar", "pelalawan", "siak", "rokan hilir"],
  ],
]);

const SCHEDULER_ISSUE_TERMS = new Set(["banjir", "kkb", "karhutla", "mbg", "megathrust"]);
const SCHEDULER_LOCATION_TERMS = new Set(SCHEDULER_LOCATION_ALIASES.keys());

const RUU_ASSET_SEIZURE_TERMS = new Set(["ruu", "perampasan", "aset"]);

export function normalizeSchedulerQueryText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function schedulerQueryTerms(value: string): string[] {
  return [
    ...new Set(
      normalizeSchedulerQueryText(value)
        .split(/\s+/)
        .map((term) => term.trim())
        .filter((term) => term.length >= 2 && term !== "and"),
    ),
  ].slice(0, 12);
}

export function schedulerRequiredTermGroups(query: string, mode: SchedulerQueryMode): string[][] {
  const terms = schedulerQueryTerms(query);
  if (terms.length === 0) return [];
  const normalizedQuery = terms.join(" ");
  const entityAliases = SCHEDULER_ENTITY_PHRASE_ALIASES.get(normalizedQuery);
  if (entityAliases) return [entityAliases];
  // Recognized issue + location queries are validated as two mandatory
  // concepts in strict/all-terms and Separate mode. This is data-driven so a
  // newly curated pair such as "banjir Demak" does not need bespoke code.
  // Keep legacy Single mode as one literal phrase because it intentionally
  // performs a broad harvest.
  const issue = terms.find((term) => SCHEDULER_ISSUE_TERMS.has(term));
  const location = terms.find((term) => SCHEDULER_LOCATION_TERMS.has(term));
  if (mode !== "single" && issue && location) {
    return [
      SCHEDULER_CONCEPT_ALIASES.get(issue) ?? [issue],
      SCHEDULER_LOCATION_ALIASES.get(location) ?? [location],
    ];
  }
  if (mode !== "all_terms" && !/\sAND\s/i.test(query)) return [[terms.join(" ")]];
  // Editorial posts often shorten "RUU Perampasan Aset" to "RUU Perampas".
  // Keep RUU mandatory and bind it to the distinctive perampas* concept, while
  // allowing the trailing word "aset" to be omitted only for this known issue.
  if (
    terms.length === RUU_ASSET_SEIZURE_TERMS.size &&
    terms.every((term) => RUU_ASSET_SEIZURE_TERMS.has(term))
  ) {
    return [
      ["ruu"],
      ["perampasan aset", "perampasan", "perampas", "merampas", "dirampas", "rampas aset"],
    ];
  }
  return terms.map((term) => SCHEDULER_CONCEPT_ALIASES.get(term) ?? [term]);
}

function compactRequiredVariants(groups: string[][]): string[] {
  let variants = [""];
  for (const group of groups) {
    const normalizedGroup = [...new Set(group.map(normalizeSchedulerQueryText).filter(Boolean))];
    variants = variants
      .flatMap((prefix) => normalizedGroup.map((term) => `${prefix}${term.replace(/\s+/g, "")}`))
      .slice(0, 32);
  }
  return variants.filter((variant) => variant.length >= 4);
}

export function schedulerExpandedQueries(query: string, mode: SchedulerQueryMode): string[] {
  if (mode !== "all_terms" && !/\sAND\s/i.test(query)) return [];
  const groups = schedulerRequiredTermGroups(query, "all_terms");
  if (groups.length < 2) return [];
  const primary = schedulerQueryTerms(query).join(" ");
  let variants = [""];
  for (const group of groups) {
    variants = variants
      .flatMap((prefix) => group.map((term) => `${prefix} ${term}`.trim()))
      .slice(0, 12);
  }
  return variants.filter((variant) => normalizeSchedulerQueryText(variant) !== primary).slice(0, 8);
}

export function schedulerQueryDiscoveryTerms(query: string, mode: SchedulerQueryMode): string[] {
  const groups = schedulerRequiredTermGroups(query, mode);
  return [
    ...new Set([
      normalizeSchedulerQueryText(query),
      ...groups.flat(),
      ...schedulerExpandedQueries(query, mode),
      ...compactRequiredVariants(groups),
    ]),
  ].filter(Boolean);
}

export function matchesSchedulerQuery(
  source: string,
  query: string,
  mode: SchedulerQueryMode,
): boolean {
  const normalizedSource = normalizeSchedulerQueryText(source);
  if (!normalizedSource) return false;
  const groups = schedulerRequiredTermGroups(query, mode);
  if (groups.length === 0) return false;
  const paddedSource = ` ${normalizedSource} `;
  const spacedMatch = groups.every((group) =>
    group.some((term) => paddedSource.includes(` ${normalizeSchedulerQueryText(term)} `)),
  );
  if (spacedMatch) return true;
  const compactSource = normalizedSource.replace(/\s+/g, "");
  return compactRequiredVariants(groups).some((variant) => compactSource.includes(variant));
}
