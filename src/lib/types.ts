// Shared types for server routes and browser code.

export type SourceKey =
  | "openalex"
  | "semanticscholar"
  | "gemini"
  | "groq"
  | "openrouter"
  | "exa"
  | "jina"
  | "hunter"
  | "mailboxlayer";

export type ApiKeys = Partial<Record<SourceKey, string>>;

export type LlmProviderChoice = "auto" | "gemini" | "groq" | "openrouter";

export type Tone = "direct" | "warm" | "technical";

export type AppSettings = {
  keys: ApiKeys;
  provider: LlmProviderChoice;
  models: { gemini: string; groq: string; openrouter: string };
  tone: Tone;
};

// ---------- taxonomy ----------

export type TaxonomyNode = {
  id: string;
  name: string;
  domainId?: string;
  domainName?: string;
  fieldId?: string;
  fieldName?: string;
  subfieldId?: string;
  subfieldName?: string;
};

export type Taxonomy = {
  domains: TaxonomyNode[];
  fields: TaxonomyNode[];
  subfields: TaxonomyNode[];
};

export type TopicNode = {
  id: string;
  name: string;
  subfieldId?: string;
  subfieldName?: string;
  fieldId?: string;
  fieldName?: string;
  domainId?: string;
  domainName?: string;
};

export type InstitutionLite = {
  id: string;
  name: string;
  country: string | null;
  ror: string | null;
  worksCount: number;
};

// ---------- scores ----------

export type ScorePart = { label: string; points: number; max: number; detail: string };
export type ScoreResult = { score: number; label: string; parts: ScorePart[] };
export type MatchReason = { label: string; detail: string };

// ---------- search ----------

export type RecencyMonths = 0 | 3 | 6 | 12 | 24;

export type SearchFilters = {
  keyword?: string;
  institutionIds?: string[];
  countryCodes?: string[];
  domainIds?: string[];
  fieldIds?: string[];
  subfieldIds?: string[];
  topicIds?: string[];
  recencyMonths?: RecencyMonths;
  seniority?: "any" | "early" | "established" | "senior";
  minHIndex?: number;
  minCitations?: number;
  funding?: "any" | "funded" | "funded12m";
  sort?: "activity" | "funding" | "citations" | "newest";
  limit?: number;
  match?: {
    keywords: string[];
    interests?: string[];
    methods?: string[];
    publications?: string[];
    summary?: string;
  };
};

export type BudgetInfo = {
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  searches: number;
  lists: number;
  singles: number;
  date: string;
  keyed: boolean;
};

export type SearchMeta = {
  budget: BudgetInfo;
  worksScanned: number;
  authorsFound: number;
  cached: boolean;
  durationMs: number;
  notes: string[];
  fallback?: string | null;
  chosenTopics?: { id: string; name: string; keyword: string }[];
};

export type SearchResult = {
  id: string;
  name: string;
  orcid: string | null;
  institution: string | null;
  institutionId: string | null;
  country: string | null;
  worksCount: number;
  citedBy: number;
  hIndex: number;
  seniority: "Early career" | "Established" | "Senior" | "Unknown";
  firstYear: number | null;
  topics: { id: string; name: string; score?: number }[];
  lastPublicationDate: string | null;
  works12m: number;
  works24m: number;
  lastOrCorresponding: boolean;
  fundedWorks: number;
  distinctFunders: number;
  awardsCount: number;
  activity: ScoreResult;
  funding: ScoreResult;
  matchReasons?: MatchReason[];
};

// ---------- works, grants, activity ----------

export type WorkLite = {
  id: string;
  title: string;
  date: string | null;
  year: number | null;
  venue: string | null;
  type: string | null;
  citedBy: number;
  doi: string | null;
  url: string | null;
  oaUrl: string | null;
  isLastAuthor: boolean;
  isCorresponding: boolean;
  funders: string[];
  awards: string[];
  tldr?: string | null;
  abstract?: string | null;
  authors?: string[];
};

export type GrantRecord = {
  source: "OpenAlex" | "NIH" | "NSF" | "UKRI" | "CORDIS";
  id?: string | null;
  title: string;
  funder?: string | null;
  amount?: number | null;
  currency?: string | null;
  start?: string | null;
  end?: string | null;
  status: "active" | "recent" | "ended" | "unknown";
  runwayMonths?: number | null;
  role?: string | null;
  org?: string | null;
  url?: string | null;
};

export type SocialPost = { text: string; date: string; url: string | null };

export type ActivitySignals = {
  lastPublicationDate: string | null;
  works12m: number;
  works24m: number;
  recentLastOrCorresponding: boolean;
  newCoauthors24m: number;
  preprints12m: number;
  arxiv?: {
    count12m: number;
    latest: string | null;
    papers: { title: string; date: string; url: string }[];
  } | null;
  bluesky?: {
    handle: string;
    lastPost: string | null;
    posts90d: number;
    posts: SocialPost[];
  } | null;
  github?: { login: string; htmlUrl: string; lastEvent: string | null; events90d: number } | null;
  labPage?: {
    url: string | null;
    fetched: boolean;
    recruiting: boolean;
    negative: boolean;
    fresh: boolean | null;
    snippet: string | null;
    signals: string[];
  } | null;
  sources: string[];
};

export type FundingBadge = {
  level: "verified_active" | "recent_history" | "paper_reported" | "unknown";
  label: string;
  detail: string;
  runwayMonths: number | null;
};

export type EmailCandidate = {
  email: string;
  pattern?: string;
  mx?: boolean | null;
  score?: number | null;
  note?: string;
};

export type EmailStep = {
  step: string;
  status: "found" | "empty" | "skipped" | "error";
  detail?: string;
};

export type EmailFinding = {
  email: string | null;
  confidence: "verified" | "found" | "guessed" | "none";
  label: "Verified" | "Found" | "Guessed" | "Not found";
  source: string;
  sourceUrl: string | null;
  domain: string | null;
  mx: boolean | null;
  verifiedBy: string | null;
  candidates: EmailCandidate[];
  steps: EmailStep[];
  notes: string[];
  directoryUrl: string | null;
  checkedAt: string;
};

export type Coauthor = { id: string; name: string; institution?: string | null; works: number };

export type ProfessorDetail = {
  id: string;
  name: string;
  orcid: string | null;
  institution: string | null;
  institutions: string[];
  institutionId: string | null;
  institutionRor: string | null;
  country: string | null;
  openAlexUrl: string;
  worksCount: number;
  citedBy: number;
  hIndex: number;
  seniority: "Early career" | "Established" | "Senior" | "Unknown";
  firstYear: number | null;
  topics: { id: string; name: string; score?: number; subfield?: string | null; field?: string | null }[];
  works: WorkLite[];
  coauthors: Coauthor[];
  signals: ActivitySignals;
  activity: ScoreResult;
  funding: ScoreResult;
  grants: GrantRecord[];
  fundingBadge: FundingBadge;
  openAlexFunders: string[];
  openAlexAwards: string[];
  notes: string[];
  budget: BudgetInfo;
  cached: boolean;
  homepageUrl?: string | null;
};

// ---------- profile and drafts ----------

export type UserPublication = {
  title: string;
  venue?: string;
  year?: string;
  summary?: string;
  link?: string;
};

export type UserProfile = {
  fullName: string;
  department: string;
  university?: string;
  email?: string;
  degree?: string;
  gradYear?: string;
  targetStart?: string;
  targetCountries?: string;
  statement?: string;
  keywords?: string;
  publications: UserPublication[];
  cvSummary?: string;
  cvInterests?: string[];
  cvMethods?: string[];
  keepCvData?: boolean;
};

export type CvExtraction = {
  name?: string;
  department?: string;
  degree?: string;
  targetStart?: string;
  summary?: string;
  researchInterests?: string[];
  methods?: string[];
  keywords?: string[];
  publications?: UserPublication[];
};

export type EvidencePaper = {
  title: string;
  year?: number | string | null;
  venue?: string | null;
  finding?: string | null;
  url?: string | null;
};

export type DraftRequest = {
  professor: {
    id: string;
    name: string;
    institution?: string | null;
    topics?: string[];
    recentWorks: EvidencePaper[];
    partnerships?: string[];
    grants?: string[];
    recruitingNote?: string | null;
  };
  user: UserProfile;
  tone: Tone;
  customNote?: string;
};

export type DraftCheckItem = { id: string; label: string; ok: boolean; detail: string };
export type DraftChecks = { pass: boolean; wordCount: number; items: DraftCheckItem[] };

export type DraftResponse = {
  subject: string;
  body: string;
  provider: string;
  checks: DraftChecks;
  sources: { label: string; url?: string | null }[];
  regenerated: boolean;
  error?: string;
};

export type FollowupRequest = {
  professorName: string;
  user: UserProfile;
  originalSubject: string;
  originalBody: string;
  daysSince?: number | null;
  tone?: Tone;
};

export type FollowupResponse = { subject: string; body: string; provider: string };

export type TrackerStatus =
  | "shortlisted"
  | "drafted"
  | "sent"
  | "replied"
  | "interview"
  | "closed";

export type SavedProfessor = {
  id: string;
  name: string;
  institution?: string | null;
  country?: string | null;
  topics: string[];
  email?: string | null;
  emailLabel?: string | null;
  activityScore?: number;
  fundingScore?: number;
  status: TrackerStatus;
  notes?: string;
  savedAt: string;
  followUpDue?: string | null;
  sentAt?: string | null;
};

export type DraftRecord = {
  id: string;
  professorId: string;
  professorName: string;
  professorEmail?: string | null;
  kind: "initial" | "followup";
  subject: string;
  body: string;
  provider?: string;
  checks?: DraftChecks;
  sources?: { label: string; url?: string | null }[];
  createdAt: string;
  tone?: Tone;
};

export type KeyTestResult = { ok: boolean; message: string };
