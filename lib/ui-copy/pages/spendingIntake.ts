import { defineCopy } from '@/lib/ui-copy/define'
import type { IntakeCoverage, IntakeMode, IntakeRunState } from '@/lib/domain/spending-automation'

type Copy = {
  subtitle: string
  checked: (time: string) => string
  stale: (time: string) => string
  missing: string
  missingHint: string
  unreadable: string
  unreadableHint: string
  ledgerUnknown: string
  snapshotUnavailable: string
  empty: string
  queueUnknown: string
  queueStale: (time: string) => string
  tiles: { automatic: string; automaticHint: string; needsPerson: string; needsPersonHint: string; manual: string; manualHint: string; behind: string; behindHint: string }
  tableTitle: string
  tableHint: string
  columns: { account: string; arrives: string; person: string; now: string; coverage: string }
  modes: Record<IntakeMode, string>
  modeDetail: Record<IntakeMode, string>
  runs: Record<IntakeRunState, string>
  coverage: Record<IntakeCoverage, string>
  through: (day: string) => string
  duty: {
    reviewLeftovers: string
    approveBatches: string
    dropInbox: string
    dropInboxThrough: (file: string, day: string) => string
    enqueueWorkbook: string
    enqueueStatement: string
    importByHand: string
    setUpSource: string
    unknown: string
  }
  files: { banksalad: string; samsung: string }
  waiting: {
    nothing: string
    batches: (count: string) => string
    since: (day: string) => string
    inboxPairs: (count: string) => string
    failed: (source: string) => string
  }
  sourcesLabel: string
  kinds: Record<string, string>
  /** A BankSalad evidence source that also turns BankSalad rows into spending. */
  spendingKind: (since: string | null) => string
  policies: { card: string; cardMerchants: (count: string) => string; bank: string; bankDescriptions: (count: string) => string; fallback: string; none: string }
  importLine: (count: string, day: string) => string
  inboxSource: string
  approveLink: string
  legendTitle: string
}

const en: Copy = {
  subtitle: 'How each spending account\'s data arrives, what still needs a person, and how far it is received.',
  checked: (time) => `Runner checked ${time}`,
  stale: (time) => `The runner last reported at ${time}. Its status may have changed since.`,
  missing: 'The runner has not published its source summary yet.',
  missingHint: 'automation-summary.json is written beside batch-queue.json on each runner tick. Until it exists, accounts show only their coverage.',
  unreadable: 'The runner\'s source summary could not be read.',
  unreadableHint: 'automation-summary.json exists but is not valid. Accounts show only their coverage.',
  ledgerUnknown: 'The runner could not list the ledger\'s sources, so accounts without a configured source show as unknown rather than manual only.',
  snapshotUnavailable: 'The spending ledger could not be read, so coverage is not shown.',
  empty: 'No spending account has data or a configured source yet. Accounts appear here once the runner or an import feeds them.',
  queueUnknown: 'The batch queue could not be read, so waiting approvals are not counted.',
  queueStale: (time) => `The batch queue was last written at ${time}, so waiting approvals are not counted.`,
  tiles: {
    automatic: 'Fully automatic',
    automaticHint: 'Collected and approved by rule',
    needsPerson: 'Waiting for a person',
    needsPersonHint: 'Approvals, inbox pairs or failed runs',
    manual: 'Fed by hand',
    manualHint: 'Files to drop or imports to run',
    behind: 'Behind',
    behindHint: 'Last transaction older than usual',
  },
  tableTitle: 'Spending accounts by intake path',
  tableHint: 'Accounts waiting for a person come first, then from the least automated to the most.',
  columns: { account: 'Account', arrives: 'Arrives by', person: 'Person\'s part', now: 'Now', coverage: 'Coverage' },
  modes: {
    autoApproval: 'Automatic approval',
    autoCollection: 'Automatic collection',
    inbox: 'Inbox',
    manualEnqueue: 'Manual enqueue',
    importOnly: 'Manual only',
    none: 'No path',
    unknown: 'Unknown',
  },
  modeDetail: {
    autoApproval: 'Collected every 30 minutes; a rule approves the rows it knows.',
    autoCollection: 'Collected every 30 minutes; each batch waits for approval.',
    inbox: 'Exports dropped in the inbox are read automatically; a batch that needs a person waits for approval.',
    manualEnqueue: 'A file is enqueued by hand with the runner command.',
    importOnly: 'Only one-time imports; nothing arrives on its own.',
    none: 'No configured source, and its rows did not come from an import.',
    unknown: 'The runner summary is missing, so the path is not known.',
  },
  runs: {
    failed: 'Failed',
    waiting: 'Waiting for approval',
    stale: 'Stale',
    unknown: 'Unknown',
    idle: 'Nothing to run',
    ran: 'Ran',
  },
  coverage: { behind: 'Behind', current: 'Current', unknown: 'Unknown', dormant: 'Dormant', noData: 'No transactions yet' },
  through: (day) => `Through ${day}`,
  duty: {
    reviewLeftovers: 'Review rows the rule leaves, such as refunds and money in, on Data Ops',
    approveBatches: 'Approve each new batch on Data Ops',
    dropInbox: 'Drop the monthly exports in the inbox',
    dropInboxThrough: (file, day) => `${file} received through ${day}`,
    enqueueWorkbook: 'Export BankSalad monthly and enqueue it with enqueue-workbook',
    enqueueStatement: 'Save the statement and enqueue it with enqueue-us when a gap appears',
    importByHand: 'Import each statement by hand; nothing repeats',
    setUpSource: 'Set up a source, or import statements by hand',
    unknown: 'Not known until the runner publishes its summary',
  },
  files: { banksalad: 'BankSalad', samsung: 'Samsung Card' },
  waiting: {
    nothing: 'Nothing waiting',
    batches: (count) => `${count} batch(es) to approve`,
    since: (day) => `since ${day}`,
    inboxPairs: (count) => `${count} inbox pair(s) to review`,
    failed: (source) => `${source} failed`,
  },
  sourcesLabel: 'Sources',
  kinds: {
    simplefin: 'SimpleFIN',
    'snaptrade-fallback': 'SnapTrade fallback',
    'snaptrade-card': 'SnapTrade capture',
    'us-evidence': 'US statement evidence',
    workbook: 'BankSalad and issuer workbook',
    'banksalad-evidence': 'BankSalad evidence',
    unknown: 'Unknown kind',
  },
  spendingKind: (since) => since ? `BankSalad spending, from ${since}` : 'BankSalad spending',
  policies: {
    card: 'All card debits approved',
    cardMerchants: (count) => `${count} listed merchant(s) approved`,
    bank: 'Money in approved',
    bankDescriptions: (count) => `${count} listed description(s)`,
    fallback: 'Dropped when the primary has the rows',
    none: 'No approval rule',
  },
  importLine: (count, day) => `One-time import · ${count} rows · last ${day}`,
  inboxSource: 'Workbook inbox',
  approveLink: 'Approve on Data Ops',
  legendTitle: 'What each path means',
}

const ko: Copy = {
  subtitle: '지출 계좌마다 자료가 어떻게 들어오는지, 사람이 할 일이 무엇인지, 어디까지 받았는지 보여줍니다.',
  checked: (time) => `러너 확인 ${time}`,
  stale: (time) => `러너의 마지막 보고는 ${time}입니다. 그 뒤로 상태가 바뀌었을 수 있습니다.`,
  missing: '러너가 아직 수집 경로 요약을 게시하지 않았습니다.',
  missingHint: 'automation-summary.json은 러너가 돌 때마다 batch-queue.json 옆에 기록됩니다. 그 전에는 계좌별 자료 기간만 보입니다.',
  unreadable: '러너의 수집 경로 요약을 읽지 못했습니다.',
  unreadableHint: 'automation-summary.json이 있지만 형식이 맞지 않습니다. 계좌별 자료 기간만 보입니다.',
  ledgerUnknown: '러너가 원장의 출처 목록을 읽지 못해, 설정된 수집 경로가 없는 계좌는 수동 전용이 아니라 확인 불가로 표시됩니다.',
  snapshotUnavailable: '지출 원장을 읽지 못해 자료 기간은 표시하지 않습니다.',
  empty: '자료나 수집 경로가 있는 지출 계좌가 아직 없습니다. 러너나 가져오기로 자료가 들어오면 여기에 나타납니다.',
  queueUnknown: '승인 대기 목록을 읽지 못해 승인 대기 건수는 세지 않았습니다.',
  queueStale: (time) => `승인 대기 목록이 ${time}에 마지막으로 기록되어 승인 대기 건수는 세지 않았습니다.`,
  tiles: {
    automatic: '완전 자동',
    automaticHint: '규칙으로 수집·승인',
    needsPerson: '사람 확인 대기',
    needsPersonHint: '승인, 수신함 짝, 실패한 실행',
    manual: '수동 공급',
    manualHint: '넣을 파일이나 직접 가져오기',
    behind: '뒤처짐',
    behindHint: '마지막 거래가 평소보다 오래됨',
  },
  tableTitle: '수집 경로별 지출 계좌',
  tableHint: '사람 확인을 기다리는 계좌가 먼저, 그다음 자동화가 덜 된 순서입니다.',
  columns: { account: '계좌', arrives: '수집 경로', person: '사람이 할 일', now: '지금', coverage: '자료 기간' },
  modes: {
    autoApproval: '자동 승인',
    autoCollection: '자동 수집',
    inbox: '수신함',
    manualEnqueue: '수동 등록',
    importOnly: '수동 전용',
    none: '경로 없음',
    unknown: '확인 불가',
  },
  modeDetail: {
    autoApproval: '30분마다 수집하고, 규칙이 아는 행은 자동 승인합니다.',
    autoCollection: '30분마다 수집하고, 묶음마다 승인을 기다립니다.',
    inbox: '수신함에 넣은 내보내기 파일을 자동으로 읽고, 사람이 볼 묶음은 승인을 기다립니다.',
    manualEnqueue: '러너 명령으로 파일을 직접 등록합니다.',
    importOnly: '일회성 가져오기만 있고, 저절로 들어오는 자료는 없습니다.',
    none: '설정된 수집 경로가 없고, 가져오기로 들어온 행도 아닙니다.',
    unknown: '러너 요약이 없어 수집 경로를 알 수 없습니다.',
  },
  runs: {
    failed: '실패',
    waiting: '승인 대기',
    stale: '오래됨',
    unknown: '확인 불가',
    idle: '실행할 자료 없음',
    ran: '실행됨',
  },
  coverage: { behind: '뒤처짐', current: '최신', unknown: '판단 불가', dormant: '휴면', noData: '거래 없음' },
  through: (day) => `${day}까지`,
  duty: {
    reviewLeftovers: '환불·입금처럼 규칙이 남긴 행은 조치 센터에서 검토',
    approveBatches: '새 묶음마다 조치 센터에서 승인',
    dropInbox: '매월 내보내기 파일을 수신함에 넣기',
    dropInboxThrough: (file, day) => `${file} ${day}까지 받음`,
    enqueueWorkbook: '매월 뱅크샐러드를 내보내 enqueue-workbook으로 등록',
    enqueueStatement: '공백이 생기면 명세서를 저장해 enqueue-us로 등록',
    importByHand: '명세서마다 직접 가져오기, 반복 경로 없음',
    setUpSource: '수집 경로를 설정하거나 명세서를 직접 가져오기',
    unknown: '러너 요약이 게시되어야 알 수 있음',
  },
  files: { banksalad: '뱅크샐러드', samsung: '삼성카드' },
  waiting: {
    nothing: '대기 없음',
    batches: (count) => `승인할 묶음 ${count}건`,
    since: (day) => `${day}부터`,
    inboxPairs: (count) => `검토할 수신함 짝 ${count}건`,
    failed: (source) => `실패한 경로: ${source}`,
  },
  sourcesLabel: '수집 경로',
  kinds: {
    simplefin: 'SimpleFIN',
    'snaptrade-fallback': 'SnapTrade 보조 수집',
    'snaptrade-card': 'SnapTrade 저장본',
    'us-evidence': '미국 명세서 증빙',
    workbook: '뱅크샐러드·카드사 워크북',
    'banksalad-evidence': '뱅크샐러드 증빙',
    unknown: '알 수 없는 종류',
  },
  spendingKind: (since) => since ? `뱅크샐러드 지출 (${since}부터)` : '뱅크샐러드 지출',
  policies: {
    card: '카드 출금 전체 자동 승인',
    cardMerchants: (count) => `지정 가맹점 ${count}곳 자동 승인`,
    bank: '입금 자동 승인',
    bankDescriptions: (count) => `지정 적요 ${count}개`,
    fallback: '주 경로에 같은 행이 있으면 제외',
    none: '자동 승인 규칙 없음',
  },
  importLine: (count, day) => `일회성 가져오기 · ${count}행 · 마지막 ${day}`,
  inboxSource: '워크북 수신함',
  approveLink: '조치 센터에서 승인',
  legendTitle: '수집 경로 설명',
}

export const spendingIntake = defineCopy({ en, ko })
