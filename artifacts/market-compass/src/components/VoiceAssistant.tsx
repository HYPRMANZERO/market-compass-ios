import WindowContext from './WindowContext';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type {ReactNode} from 'react';
import CompassQuickActions from '@/components/CompassQuickActions';
import AssistantMessageText from '@/components/AssistantMessageText';
import {isPersonalOnlyAction,type CompassActionId} from '@/lib/compassActionMenu';
import { ArrowRight, Plus, BrainCircuit, CircleHelp, LockKeyhole, Mic, MicOff, RefreshCw, Send, ShieldCheck, Speaker, VolumeX, WifiOff, X } from 'lucide-react';
import { interpretCompassCommand, type CompassCommandContext } from '@/lib/compassCommands';
import {canAnswerInstantly} from '@/lib/instantCompassRouting';
import {readAgentStream} from '@/lib/agentStreamBrowser.mjs';
import {planRequestBody,readPlanPreview} from '@/lib/agentPlanPreview';
import PersonalTaskApproval from '@/components/PersonalTaskApproval';
import {parseTransactionEntry,type TransactionIntake} from '@/lib/transactionEntryPreview';
import type {ExpenseEntry} from '@/lib/monthlyExpenses';
import type {BalanceAccount,DebtBalanceProposal} from '@/lib/debtBalanceReview';
import TransactionEntryReview from '@/components/TransactionEntryReview';
import {interpretJarvisPersonalCommand,stripCompassWakeWord} from '@/lib/jarvisPersonalCommands';
import { privateTailnetOrigin } from '@/lib/privateTailnetUrl';
import {
  CASHFLOW_REVIEW_QUESTION,describeLocalCashflowReview,isCashflowReviewHandoff
} from '@/lib/cashflowReviewHandoff';
import { personalSessionActive,PersonalModelUnavailable,type PersonalTailnetSession } from '@/lib/personalTailnetAuto';
import { approvedPersonalHosts,acquireAvailablePersonalNode } from '@/lib/personalTailnetFailover';
import {
  approvedPersonalDevices,selectedPersonalHosts,probeApprovedPersonalDevices,orderAvailableDevices,type DeviceSample,
  interpretPersonalDeviceCommand,type PersonalDeviceChoice,type PersonalDeviceStatus
} from '@/lib/personalDeviceRoster';
import { validateDesktopAiSettings, type DesktopAiSettings } from '@/lib/desktopAiSettings';
import { parseFinancialSourceHealth, sourceLabels, statusLabels, type FinancialSourceHealth } from '@/lib/financialSourceHealth';
import { chooseSpeechVoice, sortedEnglishVoices, speakingRate, voiceFriendlyText, DEVICE_DEFAULT_VOICE, type VoicePace } from '@/lib/speechVoices';
import { queueNativeSpeech } from '@/lib/speechPlayback';
import { parseOwnerBudgetView, type OwnerBudgetView } from '@/lib/ownerBudgetView';
import OwnerBudgetPanel from '@/components/OwnerBudgetPanel';
import PersonalToolDeck, { FinanceFocusDeck } from '@/components/PersonalToolDeck';
import { currentAssistantEdition } from '@/lib/assistantEdition';
import {
  eligibleToSendQueuedQuestion,isReadOnlyOfflineQuestion,validateQueuedQuestion,
  type QueuedReadOnlyQuestion
} from '@/lib/offlineAgentQueue';

type RecognitionResult = { 0: { transcript: string }; isFinal: boolean };
type RecognitionEvent = { results: ArrayLike<RecognitionResult>; resultIndex: number };
type RecognitionError = { error: string };
type BrowserRecognition = {
  processLocally?: boolean;
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionError) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type RecognitionWindow = Window & {
  webkitSpeechRecognition?: new () => BrowserRecognition;
  SpeechRecognition?: new () => BrowserRecognition;
};
type Message = { id: string; source: 'owner' | 'local' | 'ollama' | 'agent'; text: string; link?:{label:string;url:string} };
type AgentRunResult = {
  ok: true; stage: number; readOnly: true; steps: number; maxSteps: number;
  answer: string; answerSource:'private-desktop-model'; workspaceWritten: false; approvalExecutionEnabled: false;
  trace: {tool:string;label:string;status:'ok'|'unavailable';effect:'read'}[];
  results: Record<string,{available?:boolean;connected?:boolean;reason?:string}>;
  approval: null | {
    status:'draft'|'blocked';type:string;description:string;
    requiresApproval:true;executable:false;nextStep?:string;
  };
};
type SourceInventory = {
  readOnly: boolean; checkedAt: string;
  documentSources: {source:string;date:string}[];
  historicalSnapshotDate: string|null;
  savedAccountEntries: number;
  latestLocalAccountEdit: string|null;
  statements: number; transactions: number; latestStatementDate: string|null;
  emailExports: number; lunoReadOnlyKeyConfigured:boolean;
  bankOAuthConnected:boolean; bankVerifiedCurrentBalance:boolean;
  missing:string[];warnings:string[];
};
type CompactMemoryStatus = {
  enabled: boolean; exchanges:number; documents:number; archiveBytes:number;
  originalFileBytes:number; uncompressedJsonBytes:number;
  storageSavedPercent:number|null; algorithm:string;storedOn:string;modelTrained:boolean;
};
type CompactExchange = {id:string;at:string;question:string;reply:string};
type LunoStatus = {
  provider:string; connected:boolean; reason?:string; retrievedAt?:string;
  wallets?:{asset:string;balance:number;reserved:number;available:number;currencyUnit:string}[];
};

type ConnectionStatus = 'model-unavailable' | 'not-configured' | 'paused' | 'checking' | 'connected' | 'offline';
type Props = {
  context: CompassCommandContext;
  recordingEntries:ExpenseEntry[];
  recordingAccounts:BalanceAccount[];
  recordingRegion:string;
  recordingCurrency:string;
  onRecordEntries:(entries:ExpenseEntry[],balances:DebtBalanceProposal[])=>void;
  onNavigate: (path: string) => void;
  onImportDocuments?: () => void;
  settings: DesktopAiSettings;
  onSettingsChange: (settings: DesktopAiSettings) => void;
  queuedReadOnlyQuestions: QueuedReadOnlyQuestion[];
  onQueueReadOnlyQuestion:(question:string)=>QueuedReadOnlyQuestion;
  onRemoveQueuedReadOnlyQuestion:(id:string)=>void;
  onApprovePersonalTask?:(title:string,dueDate:string|null)=>void;
  auxiliaryPanel?:ReactNode;
};
const financeIdeas = [
  'What is my total debt?',
  'Which debt has the highest APR?',
  'How much extra can I afford?',
  'What market data is saved?',
  'What recurring expenses could I cut to improve cash flow?',
  'Open Debt Plan',
];
const personalIdeas = ['Help me plan my day', 'Explain a topic simply', 'Search for the latest news', 'Review my spending', 'What is my total debt?'];
const micAvailable = () => typeof window !== 'undefined' && Boolean((window as RecognitionWindow).SpeechRecognition || (window as RecognitionWindow).webkitSpeechRecognition);
const voiceAvailable = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const explainError = (error: unknown) => error instanceof Error ? error.message : 'The private desktop is unreachable.';

export default function VoiceAssistant({
  context,recordingEntries,recordingAccounts,recordingRegion,recordingCurrency,onRecordEntries,onNavigate,onImportDocuments,settings,onSettingsChange,
  queuedReadOnlyQuestions,onQueueReadOnlyQuestion,onRemoveQueuedReadOnlyQuestion,onApprovePersonalTask,auxiliaryPanel
}: Props) {
  // Only an intent marker travels in the route; all figures remain in the
  // already-unlocked local ledger and are never embedded in the URL.
  const [cashflowReview] = useState(()=>typeof window!=='undefined'&&
    isCashflowReviewHandoff(window.location.search));
  const [messages, setMessages] = useState<Message[]>([{
    id: 'welcome', source: 'local',
    text: currentAssistantEdition() === 'finance'
      ? 'Welcome back to Compass Financial Advisor. Ask about your accounts, spending, debt, financial documents, markets and plans. My tools are read-only.'
      : 'Welcome back to Compass Personal, your personal and financial assistant. Ask about daily plans, writing, research, budgeting or markets. Private actions require permission.'
  }]);
  const [recordingReview,setRecordingReview]=useState<{id:number;intake:TransactionIntake}|null>(null);
  const [query, setQuery] = useState(cashflowReview?CASHFLOW_REVIEW_QUESTION:'');
  const [recognitionSupported] = useState(micAvailable);
  const [speakingSupported] = useState(voiceAvailable);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('');
  const [voicePreviewStatus,setVoicePreviewStatus] = useState('');
  const [formError, setFormError] = useState('');
  const [host, setHost] = useState(settings.url || (typeof window !== 'undefined' ? privateTailnetOrigin(window.location.origin) || '' : ''));
  // When the full PWA is served privately through Tailscale, keep the AI same-origin.
  // The original GitHub Pages edition may instead use a private *.ts.net AI URL.
  const tailnetSameOrigin = typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.ts.net')
      ? privateTailnetOrigin(window.location.origin) : null;
  const publicPagesEdition = typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io');
  const financeEdition = currentAssistantEdition() === 'finance';
  // First-run suggestions: only real capabilities, and tapping one fills the
  // composer rather than sending, so nothing leaves the device by accident.
  const examplePrompts = financeEdition
    ? ['Which debt should I clear first?', 'What did I spend this salary cycle?', 'Explain my emergency reserve target.']
    : ['Help me plan my week.', 'What did I spend this salary cycle?', 'What can you do offline?'];
  const usePrompt = (text: string) => {
    setQuery(text);
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('textarea.mc-composer-input')?.focus();
    });
  };
  // An independently protected standby can take over if HYPRBOX is down.
  // Both origins are validated private HTTPS .ts.net endpoints. No keys or
  // owner data are embedded in the GitHub Pages build.
  const tailnetHosts = !financeEdition && publicPagesEdition
    ? approvedPersonalHosts(import.meta.env.VITE_MC_PERSONAL_TAILNET_ORIGIN,
      import.meta.env.VITE_MC_PERSONAL_TAILNET_FALLBACK_ORIGIN,settings.url)
    : [];
  const tailnetHostKey=tailnetHosts.join('|');
  // Only the harmless choice enum survives navigating away from the AI tab.
  // No device address, bearer, private data or operator token is stored here.
  const [deviceChoice,setDeviceChoice]=useState<PersonalDeviceChoice>(()=>{
    try{
      const saved=window.sessionStorage.getItem('mc-personal-device-choice-v1');
      return saved==='primary'||saved==='standby'?saved:'auto';
    }catch{return 'auto';}
  });
  const deviceSamples=useRef<DeviceSample[]>([]);
  const tailnetDevices=approvedPersonalDevices(tailnetHosts);
  const tailnetConnectHosts=selectedPersonalHosts(tailnetHosts,deviceChoice);
  const tailnetConnectKey=tailnetConnectHosts.join('|');
  const [deviceStatuses,setDeviceStatuses]=useState<Record<string,PersonalDeviceStatus>>({});
  const [deviceProbeNonce,setDeviceProbeNonce]=useState(0);
  const preferredTailnet=tailnetConnectHosts[0]||null;
  const [personalTailnetSession,setPersonalTailnetSession]=useState<PersonalTailnetSession|null>(null);
  const [personalTailnetStatus,setPersonalTailnetStatus]=useState<'checking'|'connected'|'offline'|'model-unavailable'>('checking');
  const [tailnetRetryNonce,setTailnetRetryNonce]=useState(0);
  const tailnetConnected=tailnetConnectHosts.includes(personalTailnetSession?.origin||'') &&
    personalSessionActive(personalTailnetSession,personalTailnetSession?.origin||null);
  const [secret, setSecret] = useState(settings.token);
  const [shareDocumentFacts,setShareDocumentFacts]=useState(false);
  const [shareFinancialContext, setShareFinancialContext] = useState(settings.shareFinancialContext);
  const [connection, setConnection] = useState<ConnectionStatus>('not-configured');
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [streamAvailable, setStreamAvailable] = useState(false);
  const [planAvailable, setPlanAvailable] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [provisional,setProvisional]=useState('');
  const activeGeneration=useRef<{id:number;controller:AbortController}|null>(null);
  const agentMode = true; // Private model is always invoked through bounded read-only agent.
  const [lastAgent, setLastAgent] = useState<AgentRunResult | null>(null);
  const [sourceInventory, setSourceInventory] = useState<SourceInventory | null>(null);
  const [ownerBudget, setOwnerBudget] = useState<OwnerBudgetView | null>(null);
  const [ownerBudgetAvailable, setOwnerBudgetAvailable] = useState(false);
  const [sourceHealth, setSourceHealth] = useState<FinancialSourceHealth | null>(null);
  const [luno, setLuno] = useState<LunoStatus | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceRefresh, setSourceRefresh] = useState(0);
  const [memoryInfo, setMemoryInfo] = useState<CompactMemoryStatus | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryError, setMemoryError] = useState('');
  const microphone = useRef<BrowserRecognition | null>(null);
  // Safari may release a short utterance before playback unless we hold a ref.
  const speechUtterance = useRef<SpeechSynthesisUtterance | null>(null);
  const chatLog = useRef<HTMLDivElement | null>(null);
  const messageSerial = useRef(0);
  const probeSerial = useRef(0);
  const sendRef = useRef<(text: string) => void>(() => {});
  const connected = tailnetConnected || (deviceChoice==='auto' && settings.enabled && connection === 'connected');
  const planEnabled=connected&&(tailnetConnected?personalTailnetSession?.agentPlanEnabled===true:planAvailable);
  const modelUnavailable=(deviceChoice==='auto'&&connection==='model-unavailable')||personalTailnetStatus==='model-unavailable';
  const add = (source: Message['source'], text: string, link?:Message['link']) => setMessages(old => [...old, {
    id: crypto.randomUUID(), source, text, ...(link?{link}:{}),
  }].slice(-35));

  // The encrypted vault is the ONLY persistence layer. Never use localStorage,
  // URL params, cookies or browser autofill for the bearer token.
  useEffect(() => {
    setHost(settings.url || (privateTailnetOrigin(window.location.origin) || ''));
    setSecret(settings.token);
    setShareFinancialContext(settings.shareFinancialContext);
  }, [settings.url, settings.token, settings.shareFinancialContext]);

  useEffect(() => {
    // scrollIntoView can also scroll the root document on iOS; only move messages.
    const log=chatLog.current;
    // Keep the linked cash-flow summary visible on first entry; subsequent
    // replies continue to scroll within the conversation, not the page.
    if(log && !(cashflowReview && messages.length===1))log.scrollTo({top:log.scrollHeight,behavior:'smooth'});
  }, [messages,cashflowReview]);

  useEffect(()=>{const log=chatLog.current;if(provisional&&log)log.scrollTop=log.scrollHeight;},[provisional]);

  useEffect(() => {
    if (!speakingSupported) return;
    const synth=window.speechSynthesis;
    const refresh=()=>setAvailableVoices(sortedEnglishVoices(synth.getVoices()));
    const whenVisible=()=>{ if(document.visibilityState==='visible') refresh(); };
    refresh();
    synth.addEventListener('voiceschanged',refresh);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',whenVisible);
    return ()=>{
      synth.removeEventListener('voiceschanged',refresh);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',whenVisible);
    };
  }, [speakingSupported]);

  useEffect(() => () => {
    probeSerial.current++;
    messageSerial.current++;
    activeGeneration.current?.controller.abort();
    activeGeneration.current=null;
    const recognition = microphone.current;
    microphone.current = null;
    try { recognition?.abort(); } catch { /* Recognition already stopped. */ }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }, []);

  // Personal is always on when a private Tailscale Serve endpoint is reachable.
  // No login toggle, API secret, persistent browser bearer or background job.
  useEffect(()=>{
    if(!tailnetConnectHosts.length)return;
    let live=true,checking=false,renewAt=0;
    async function check(){
      if(!live||checking||document.visibilityState==='hidden')return;
      if(!navigator.onLine){
        setPersonalTailnetSession(null);setPersonalTailnetStatus('offline');return;
      }
      if(Date.now()+90000<renewAt)return;
      checking=true;setPersonalTailnetStatus(previous=>previous==='connected'?previous:'checking');
      try{
        const order=deviceChoice==='auto'?orderAvailableDevices(tailnetConnectHosts,deviceSamples.current,Date.now()):tailnetConnectHosts;
        const session=await acquireAvailablePersonalNode(order);
        if(live){
          renewAt=session.expiresAt;
          setPersonalTailnetSession(session);setPersonalTailnetStatus('connected');
        }
      }catch(error){
        if(live){renewAt=0;setPersonalTailnetSession(null);setPersonalTailnetStatus(error instanceof PersonalModelUnavailable?'model-unavailable':'offline');}
      }finally{checking=false;}
    }
    const visible=()=>{if(document.visibilityState==='visible')void check();};
    const online=()=>{renewAt=0;void check();};
    const offline=()=>{renewAt=0;setPersonalTailnetSession(null);setPersonalTailnetStatus('offline');};
    void check();
    const interval=window.setInterval(()=>{if(document.visibilityState==='visible')void check();},30000);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',online);window.addEventListener('offline',offline);
    return ()=>{
      live=false;window.clearInterval(interval);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',online);window.removeEventListener('offline',offline);
    };
  },[tailnetConnectKey,tailnetRetryNonce]);

  // Only pinned owner-authorized Compass Core peers are inspected. No LAN
  // discovery. Session probe tokens are discarded; browser storage is untouched.
  useEffect(()=>{
    if(!tailnetHosts.length)return;
    let live=true,checking=false;
    async function checkDevices(){
      if(!live||checking||document.visibilityState==='hidden')return;
      if(!navigator.onLine){
        setDeviceStatuses(Object.fromEntries(tailnetHosts.map(origin=>[origin,'unreachable' as const])));
        return;
      }
      checking=true;
      try{
        const samples:DeviceSample[]=[];
        const report=await probeApprovedPersonalDevices(tailnetHosts,fetch,sample=>samples.push(sample));
        if(live){deviceSamples.current=samples;setDeviceStatuses(report);}
      }catch{
        if(live)setDeviceStatuses({});
      }finally{checking=false;}
    }
    const refresh=()=>{if(document.visibilityState==='visible')void checkDevices();};
    void checkDevices();
    const timer=window.setInterval(refresh,90000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('online',refresh);
    return ()=>{
      live=false;window.clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('online',refresh);
    };
  },[tailnetHostKey,deviceProbeNonce]);

  function selectPersonalDevice(choice:PersonalDeviceChoice):boolean{
    if(financeEdition||!publicPagesEdition)return false;
    if(!selectedPersonalHosts(tailnetHosts,choice).length){
      setStatus('That device is not in the approved Compass Core roster.');
      return false;
    }
    if(busy){
      setStatus('Wait for the current AI response before switching devices.');
      return false;
    }
    // Never carry a host-bound session token to a different selected device.
    setPersonalTailnetSession(null);
    setPersonalTailnetStatus('checking');
    setDeviceChoice(choice);
    try{window.sessionStorage.setItem('mc-personal-device-choice-v1',choice);}catch{/* memory-only fallback */}
    setTailnetRetryNonce(n=>n+1);
    setDeviceProbeNonce(n=>n+1);
    setStatus(choice==='auto'
      ?'Automatic private connection requested; checking authorized nodes.'
      :'Checking the selected approved private AI device.');
    return true;
  }

  // Reconnect after every vault unlock, and on visibility/network changes.
  // A failed connection does not discard or disable the encrypted settings.
  useEffect(() => {
    setStreamAvailable(false);setPlanAvailable(false);
    if (!settings.enabled) {
      setConnection(settings.url ? 'paused' : 'not-configured');
      setConnectionMessage('');
      return;
    }
    const url = privateTailnetOrigin(settings.url);
    if (!url || settings.token.length < 48) {
      setConnection('offline');
      setConnectionMessage('Saved desktop details are incomplete. Edit and save the connection below.');
      return;
    }
    let active = true;
    let current: AbortController | null = null;
    let checking = false;
    async function check() {
      // A visibility or online event can arrive while a previous probe is
      // still pending. Never start a second request that cancels the first.
      if (!active || checking) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnection('offline');
        setConnectionMessage('This device is offline. Saved settings will reconnect when the network returns.');
        return;
      }
      checking = true;
      const id = ++probeSerial.current;
      const controller = new AbortController();
      current = controller;
      const timer = window.setTimeout(() => controller.abort(), 15000);
      // Keep an established connection usable while performing a background
      // health check. Flipping 'connected' -> 'checking' previously unmounted
      // the source reader and aborted valid /api/sources and /api/balances
      // requests in Firefox (NS_BINDING_ABORTED).
      setConnection(previous => previous === 'connected' ? previous : 'checking');
      try {
        const response = await fetch(url + '/api/session', {
          method: 'GET', mode: 'cors', credentials: privateTailnetOrigin(settings.url) === window.location.origin ? 'same-origin' : 'omit', cache: 'no-store',
          signal: controller.signal,
          headers: { Authorization: `Bearer ${settings.token}` },
        });
        const payload: unknown = await response.json();
        if (response.status === 401) throw Error('Saved desktop access token was rejected. Re-enter the current desktop token and save.');
        if (response.status === 429) {
          // The server is busy/rate-limited, not necessarily disconnected.
          // Keep the previously validated session and retry on the next
          // scheduled check rather than aborting all source requests.
          if (active && probeSerial.current === id) {
            setConnection(previous => previous === 'connected' ? previous : 'offline');
            setConnectionMessage('Desktop status checks are temporarily rate-limited. Connection will be rechecked automatically.');
          }
          return;
        }
        if (!response.ok || !payload || typeof payload !== 'object' ||
            !('authorized' in payload) || payload.authorized !== true)
          throw Error('The desktop AI service is not responding as an authorized session.');
        if (!('modelAvailable' in payload) || payload.modelAvailable !== true) {
          const why = 'reason' in payload && typeof payload.reason === 'string'
            ? payload.reason : 'The configured Compass model is not available.';
          if (active && probeSerial.current === id) {
            setStreamAvailable(false);setPlanAvailable(false);
            setConnection('model-unavailable');
            setConnectionMessage(why);
          }
          return;
        }
        if (!active || probeSerial.current !== id) return;
        setStreamAvailable('agentStreamEnabled' in payload && payload.agentStreamEnabled === true);
        setPlanAvailable('agentPlanEnabled' in payload && payload.agentPlanEnabled===true);
        setConnection('connected');
        setConnectionMessage('Private desktop AI connected. Reconnection is automatic while the app is open and unlocked.');
      } catch (err) {
        if (!active || probeSerial.current !== id || controller.signal.aborted && !navigator.onLine) return;
        setConnection('offline');
        setConnectionMessage(`Auto-reconnect pending: ${explainError(err)}. Offline commands still work.`);
      } finally {
        checking = false;
        window.clearTimeout(timer);
      }
    }
    const whenVisible = () => { if (document.visibilityState === 'visible') void check(); };
    const whenOnline = () => { void check(); };
    const whenOffline = () => { current?.abort(); setConnection('offline'); setConnectionMessage('Offline. Will reconnect automatically.'); };
    void check();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check();
    }, 120_000);
    window.addEventListener('online', whenOnline);
    window.addEventListener('offline', whenOffline);
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      active = false; probeSerial.current++; current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('online', whenOnline);
      window.removeEventListener('offline', whenOffline);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [settings.enabled, settings.url, settings.token, reconnectNonce]);

  // Sensitive source data stays on the private desktop. The UI fetches only
  // a brief inventory and a GET-only Luno balance, never raw emails or statements.
  useEffect(() => {
    if (!connected) {
      // Preserve the last retrieved status for reference while disconnected.
      // On reconnection, the endpoints are queried again with fresh data.
      setSourceLoading(false);
      setOwnerBudget(null);
      setOwnerBudgetAvailable(false);
      return;
    }
    const origin = privateTailnetOrigin(settings.url);
    if (!origin) return;
    // Avoid showing a private snapshot from a previously connected host/token.
    setOwnerBudget(null);
    setOwnerBudgetAvailable(false);
    let active = true;
    let inFlight = false;
    const controllers = new Set<AbortController>();
    const request = async (path: string) => {
      const controller = new AbortController();
      controllers.add(controller);
      const timer = window.setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(origin + path, {
          mode: 'cors', credentials: privateTailnetOrigin(settings.url) === window.location.origin ? 'same-origin' : 'omit', cache: 'no-store', signal: controller.signal,
          headers: { Authorization: `Bearer ${settings.token}` }
        });
        if (!response.ok) throw Error('The desktop source service returned HTTP ' + response.status);
        return await response.json() as Record<string, unknown>;
      } finally { clearTimeout(timer); controllers.delete(controller); }
    };
    const refresh = async () => {
      if (!active || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      setSourceLoading(true);
      try {
        // A slow/unavailable provider must never hide the independent
        // document inventory. Always settle both requests and display
        // the specific endpoint that failed.
        const [inventoryResult, balanceResult, budgetResult] = await Promise.allSettled([
          request('/api/sources'), request('/api/balances'), request('/api/owner-budget')
        ]);
        if (!active) return;
        const errors: string[] = [];
        if (inventoryResult.status === 'fulfilled') {
          const sources = inventoryResult.value;
          if (sources.ok === true && sources.inventory && typeof sources.inventory === 'object') {
            setSourceInventory(sources.inventory as SourceInventory);
            // Older desktop bridges have no health field: show inventory but
            // never infer freshness or bank connectivity from that omission.
            setSourceHealth(parseFinancialSourceHealth(sources.health));
          } else {
            errors.push('Financial documents: invalid source inventory response.');
          }
        } else {
          errors.push('Financial documents: ' + explainError(inventoryResult.reason));
        }
        if (balanceResult.status === 'fulfilled') {
          const balances = balanceResult.value;
          if (balances.ok === true && balances.source && typeof balances.source === 'object') {
            setLuno(balances.source as LunoStatus);
          } else {
            errors.push('Luno: invalid wallet status response.');
          }
        } else {
          errors.push('Luno: ' + explainError(balanceResult.reason));
        }
        if (budgetResult.status === 'fulfilled') {
          const response=budgetResult.value;
          if (response.ok===true && response.readOnly===true &&
              response.bankVerified===false && response.browserVaultSynchronized===false &&
              Object.prototype.hasOwnProperty.call(response,'ownerBudget')) {
            const view=response.ownerBudget===null ? null : parseOwnerBudgetView(response.ownerBudget);
            if (response.ownerBudget===null || view) {
              setOwnerBudget(view);
              setOwnerBudgetAvailable(true);
            } else {
              setOwnerBudget(null);setOwnerBudgetAvailable(false);
              errors.push('Shared budget: invalid read-only response.');
            }
          } else {
            errors.push('Shared budget: unavailable or old bridge version.');
          }
        } else {
          errors.push('Shared budget: '+explainError(budgetResult.reason));
        }
        setSourceError(errors.length
          ? 'Private source refresh was incomplete. ' + errors.join(' ') + ' Offline planning still works.'
          : '');
      } catch (error) {
        if (active) setSourceError('Private source refresh failed unexpectedly: ' + explainError(error));
      } finally { inFlight = false; if (active) setSourceLoading(false); }
    };
    void refresh();
    const interval=window.setInterval(() => {void refresh();},5*60*1000);
    const resume=() => { if(document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange',resume);
    return () => {
      active=false; controllers.forEach(x=>x.abort()); window.clearInterval(interval);
      document.removeEventListener('visibilitychange',resume);
    };
  }, [connected, settings.url, settings.token, sourceRefresh]);

  async function readCompactMemory(loadHistory = false) {
    if (!connected) return;
    const origin = privateTailnetOrigin(settings.url);
    if (!origin) return;
    setMemoryBusy(true);
    try {
      const response = await fetch(origin + '/api/memory', {
        method: 'GET', mode: 'cors', credentials: privateTailnetOrigin(settings.url) === window.location.origin ? 'same-origin' : 'omit', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + settings.token },
      });
      if (!response.ok) throw Error('Desktop memory returned HTTP ' + response.status);
      const body = await response.json() as { ok?: boolean; stats?: CompactMemoryStatus; recent?: CompactExchange[] };
      if (body.ok !== true || !body.stats || !Array.isArray(body.recent)) throw Error('Invalid desktop memory response.');
      setMemoryInfo(body.stats);
      setMemoryError('');
      if (loadHistory) {
        const history = body.recent.flatMap(entry => [
          {id:'memory-'+entry.id+'-question', source:'owner' as const, text:entry.question},
          {id:'memory-'+entry.id+'-reply', source:'ollama' as const, text:entry.reply},
        ]);
        setMessages([{
          id:'welcome', source:'local' as const, text:'Your saved private desktop conversations are available below.',
        }, ...history].slice(-45));
        setStatus('Loaded saved desktop AI history. Your encrypted vault stays on HYPRBOX.');
      }
    } catch (error) {
      setMemoryError('Compact Vault unavailable: ' + explainError(error) + '. Update and restart HYPRBOX if necessary.');
    } finally { setMemoryBusy(false); }
  }

  async function changeCompactMemory(method: 'POST' | 'DELETE') {
    if (!connected) return;
    if (method === 'DELETE' && !window.confirm(
      'Permanently clear the encrypted desktop conversation history AND archived documents? Your original financial source files will not be deleted.'
    )) return;
    const origin = privateTailnetOrigin(settings.url);
    if (!origin) return;
    setMemoryBusy(true);
    try {
      const response = await fetch(origin + (method === 'POST' ? '/api/memory/archive' : '/api/memory'), {
        method, mode:'cors', credentials: privateTailnetOrigin(settings.url) === window.location.origin ? 'same-origin' : 'omit', cache:'no-store',
        headers: { Authorization: 'Bearer ' + settings.token },
      });
      if (!response.ok) throw Error('Desktop memory operation returned HTTP ' + response.status);
      const body = await response.json() as {ok?:boolean;stats?:CompactMemoryStatus;archived?:{added:number;unchanged:number;documents:number;warnings:string[]}};
      if (body.ok !== true) throw Error('The desktop did not confirm the operation.');
      setMemoryError('');
      if (body.stats) setMemoryInfo(body.stats);
      setStatus(method === 'POST'
        ? 'Encrypted file archive updated: ' + (body.archived?.added ?? 0) + ' added or updated; ' +
          (body.archived?.unchanged ?? 0) + ' unchanged. Only permitted local files are included.'
        : 'Encrypted desktop memory and document archive cleared.');
      if (method === 'DELETE') setMessages([]);
    } catch (error) { setMemoryError(explainError(error)); }
    finally { setMemoryBusy(false); }
  }

  useEffect(() => {
    if (!connected) { setMemoryInfo(null); return; }
    // Read-only snapshot when a user unlocks and connects. No polling of history.
    void readCompactMemory(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, settings.url, settings.token]);

  function speak(answer: string, preview=false) {
    if ((!settings.speakReplies && !preview) || !voiceAvailable()) {
      if(preview)setVoicePreviewStatus('This browser does not offer speech playback.');
      return;
    }
    try {
      const synth=window.speechSynthesis;
      const utterance=new SpeechSynthesisUtterance(voiceFriendlyText(answer));
      const best=chooseSpeechVoice(synth.getVoices(),settings.voiceURI);
      if(settings.voiceURI===DEVICE_DEFAULT_VOICE){
        // Let iOS choose the system default and its own locale.
      }else if(best){utterance.voice=best;utterance.lang=best.lang;}
      else utterance.lang='en-ZA';
      utterance.rate=speakingRate(settings.voicePace);
      utterance.pitch=1;
      speechUtterance.current=utterance;
      if(preview)setVoicePreviewStatus('Starting device voice preview…');
      utterance.onstart=()=>{
        if(preview)setVoicePreviewStatus('Playing device voice'+
          (utterance.voice?' · '+utterance.voice.name:' · system default')+'.');
      };
      utterance.onend=()=>{
        if(speechUtterance.current===utterance)speechUtterance.current=null;
        if(preview)setVoicePreviewStatus('Preview finished. Select another listed voice if the sound was too robotic.');
      };
      utterance.onerror=(event)=>{
        if(speechUtterance.current===utterance)speechUtterance.current=null;
        const code=typeof event.error==='string'?event.error:'unavailable';
        if(preview)setVoicePreviewStatus('Voice preview failed ('+code+
          '). Try Use device system default voice, then Preview this voice again.');
        else setStatus('Safari speech playback failed ('+code+'). The written response remains available.');
      };
      // Unlike cancel-then-speak, this does not cancel an already-idle iOS
      // speech queue just before a user-triggered short preview.
      queueNativeSpeech(synth,utterance);
    } catch {
      if(preview)setVoicePreviewStatus('Device voice preview is unavailable. The reply text is still accessible.');
      else setStatus('Audio playback is unavailable; the reply is still available as text.');
    }
  }

  function saveConnection(urlOverride?: string) {
    setFormError('');
    try {
      const saved = validateDesktopAiSettings({
        ...settings,
        url: urlOverride ?? host, token: secret, enabled: true, shareFinancialContext,
        speakReplies: settings.speakReplies,
      });
      onSettingsChange(saved);
      setHost(saved.url);
      setSecret(saved.token);
      setReconnectNonce(n => n + 1);
      setStatus('Private AI settings stored in the encrypted vault. The app will check your desktop automatically whenever you unlock it.');
    } catch (err) { setFormError(explainError(err)); }
  }

  function pauseConnection() {
    onSettingsChange({ ...settings, enabled: false });
    setConnection('paused');
    setConnectionMessage('Desktop AI paused. Your encrypted settings are retained; resume whenever you choose.');
  }

  function forgetConnection() {
    if (!window.confirm('Forget this desktop AI connection and delete its saved access token from the encrypted workspace?')) return;
    onSettingsChange({
      ...settings, url: '', token: '', enabled: false, shareFinancialContext: false,
      speakReplies: settings.speakReplies,
    });
    setHost(''); setSecret(''); setShareFinancialContext(false);
    setConnection('not-configured'); setConnectionMessage('');
    setStatus('Saved desktop connection forgotten. Existing encrypted backups may still contain earlier settings.');
  }

  function stopGeneration(){
    const active=activeGeneration.current;
    if(!active)return;
    messageSerial.current++;
    activeGeneration.current=null;
    active.controller.abort();
    setProvisional('');setBusy(false);
    setStatus('Response stopped. No action executed. Queued questions remain saved.');
  }

  // The owner explicitly requests a metadata-only plan; do not append a chat
  // message, send financial summaries, call the model or replay on failure.
  async function previewCurrentPlan(){
    const prompt=query.trim();
    if(!planEnabled||!prompt||prompt.length>500||busy||listening||activeGeneration.current)return;
    const tailnet=tailnetConnected&&personalTailnetSession!==null;
    const url=tailnet?personalTailnetSession.origin:privateTailnetOrigin(settings.url);
    const bearer=tailnet?personalTailnetSession.token:settings.token;
    if(!url||!bearer)return;
    const id=++messageSerial.current;
    const controller=new AbortController();
    activeGeneration.current={id,controller};setBusy(true);setOptionsOpen(false);
    setStatus('Preparing read-only plan…');
    const timer=window.setTimeout(()=>controller.abort(),15000);
    try{
      const res=await fetch(url+(tailnet?'/api/personal/agent/run':'/api/agent/run'),{
        method:'POST',mode:'cors',credentials:url===window.location.origin?'same-origin':'omit',
        cache:'no-store',redirect:'error',signal:controller.signal,
        headers:{Authorization:`Bearer ${bearer}`,'Content-Type':'application/json'},
        body:planRequestBody(prompt),
      });
      if(messageSerial.current!==id||controller.signal.aborted)return;
      if(!res.ok)throw Error('Plan unavailable');
      const plan=readPlanPreview(await res.json());
      if(messageSerial.current!==id||controller.signal.aborted)return;
      setStatus(plan.approvalRequired?'Plan only: approval required. No execution is available.':
        plan.labels.length?'Proposed local reads: '+plan.labels.join(' → ')+'. No source read or action executed.':
        'No eligible local read steps. No source read or action executed.');
    }catch{
      if(messageSerial.current===id)setStatus('Plan preview unavailable. Your draft is unchanged; nothing was executed or resent.');
    }finally{
      window.clearTimeout(timer);
      if(activeGeneration.current?.id===id)activeGeneration.current=null;
      if(messageSerial.current===id)setBusy(false);
    }
  }

  async function askDesktop(prompt: string, id: number, queuedId?:string) {
    const useTailnet=tailnetConnected && personalTailnetSession!==null;
    const url = useTailnet ? personalTailnetSession.origin : privateTailnetOrigin(settings.url);
    const bearer = useTailnet ? personalTailnetSession.token : settings.token;
    if (!url || !bearer || !connected) {if(messageSerial.current===id)setBusy(false);return;}
    if(activeGeneration.current)return;
    const controller = new AbortController();
    activeGeneration.current={id,controller};setProvisional('');
    const timer = window.setTimeout(() => controller.abort(), 130000); // Local Qwen 4B CPU inference may need up to ~2 minutes.
    try {
      const validAccount = (a: CompassCommandContext['accounts'][number]) =>
        a.name.trim().length > 0 && [a.balance, a.apr, a.minimumPayment].every(v =>
          typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0);
      // Sharing financial context is opt-in AND relevant-topic-only. A greeting or
      // unrelated question must not transmit salary, account or spending figures.
      const wantsFinancialContext = /\b(debts?|loans?|credit\s*cards?|budgets?|spend(?:ing)?|expenses?|salary|salaries|hourly|earnings?|hours?\s*worked|pay\s*rate|income|cash\s*flow|cashflow|costs?|cut(?:ting|s)?|savings?|afford|repayments?|luno|wallets?|balances?|bank(?:ing)?|accounts?|transactions?|investments?|markets?|financial|finances?|my\s*plan|my\s*situation|financial\s*pulse|after[ -]?bills|money\s*left|safe\s*to\s*spend|available\s*cash|cash\s*position)\b/i.test(prompt);
      const wantsDocuments=/\b(?:documents?|statements?|payslips?|invoices?|instalments?|quotations?)\b/i.test(prompt);
      const includeFacts=settings.shareFinancialContext&&shareDocumentFacts&&wantsDocuments;
      const documentFacts=includeFacts?(context.localFinanceDocuments??[]).slice().sort((a,b)=>b.importedAt.localeCompare(a.importedAt))
        .flatMap(doc=>(doc.accountProfile?.facts??[]).slice(0,4).map(fact=>({
          category:doc.accountProfile!.category,field:fact.field,amount:fact.amount,
          asOf:fact.asOf,ratePercent:fact.ratePercent
        }))).slice(0,12):undefined;
      const summary = settings.shareFinancialContext && (wantsFinancialContext||includeFacts) ? {
        currency: context.currency,
        accounts: context.accounts.filter(validAccount).slice(0, 30).map(a => ({
          name: a.name.slice(0,60), balance: Number(a.balance),
          apr: Number(a.apr), minimumPayment: Number(a.minimumPayment)
        })),
        monthlyIncome: context.privateBudget?.monthlyIncome ?? '',
        monthlyEssentials: context.privateBudget?.monthlyEssentials ?? '',
        liquidFunds: context.privateBudget?.liquidFunds ?? '',
        reserveTarget: context.privateBudget?.reserveTarget ?? '',
        expenseSummary: context.expenseSummary,
        financialPulse:context.financialPulse,
        documentFacts,
      } : undefined;
      const useAgent = agentMode; // The local model always handles online queries via read-only agent.
      const runRoute = useTailnet ? '/api/personal/agent/run' : '/api/agent/run';
      const streamRoute = useTailnet ? '/api/personal/agent/stream' : '/api/agent/stream';
      let streamEnabled = useTailnet ? personalTailnetSession.agentStreamEnabled === true : streamAvailable;
      const route = streamEnabled ? streamRoute : runRoute;
      const request: RequestInit = {
        method: 'POST', mode: 'cors', credentials: privateTailnetOrigin(settings.url) === window.location.origin ? 'same-origin' : 'omit', cache: 'no-store',
        signal: controller.signal, redirect: 'error',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: prompt, financialContext: summary }),
      };
      let response = await fetch(url + route, request);
      // A disabled gateway can reject the route before inference. Avoid retrying
      // timeouts or interrupted streams that may already have reached the model.
      if (streamEnabled && response.status === 404) {
        await response.body?.cancel().catch(() => {});
        if (useTailnet) {
          setPersonalTailnetSession(previous => previous && previous.token === bearer ? {...previous, agentStreamEnabled:false} : previous);
        } else {
          setStreamAvailable(false);
        }
        streamEnabled = false;
        response = await fetch(url + runRoute, request);
      }
      const allowPreview=!financeEdition&&/^(?:what is a palindrome|what is photosynthesis|explain recursion)\??$/i.test(prompt.trim());
      const payload: unknown = streamEnabled&&response.ok
        ?await readAgentStream(response,{signal:controller.signal,allowPreview,onPreview:text=>{
          if(messageSerial.current===id&&!controller.signal.aborted)setProvisional(text);
        }})
        :await response.json();
      if (messageSerial.current !== id || controller.signal.aborted) return;
      if(response.status===403 && financeEdition && payload && typeof payload==='object' &&
         'error' in payload && payload.error==='Compass Financial Advisor handles finance only. Open Compass Personal for general assistance.'){
        add('local',payload.error);setStatus('Finance-only scope enforced by Compass Core.');return;
      }
      if (!response.ok) throw Error(`Desktop AI returned HTTP ${response.status}. Check the local service and model.`);
      if (!payload || typeof payload !== 'object') throw Error('Desktop AI returned an invalid response.');
      if (messageSerial.current !== id) return;
      if (useAgent) {
        if (!('answer' in payload) || typeof payload.answer !== 'string' ||
          !('readOnly' in payload) || payload.readOnly !== true ||
          !('approvalExecutionEnabled' in payload) || payload.approvalExecutionEnabled !== false ||
          !('workspaceWritten' in payload) || payload.workspaceWritten !== false ||
          !('answerSource' in payload) || payload.answerSource !== 'private-desktop-model' ||
          !('trace' in payload) || !Array.isArray(payload.trace)) {
          throw Error('Desktop agent did not confirm a read-only response.');
        }
        const agentResult = payload as AgentRunResult;
        setLastAgent(agentResult);
        add('agent', agentResult.answer.slice(0,1600)); speak(agentResult.answer);
        setStatus(`Read-only agent · ${agentResult.steps} source${agentResult.steps===1?'':'s'} checked (maximum ${agentResult.maxSteps}). No records changed.`);
      } else {
        if (!('reply' in payload) || typeof payload.reply !== 'string' ||
          !('answerSource' in payload) || payload.answerSource !== 'private-desktop-model')
          throw Error('Desktop did not confirm an Compass-generated chat response.');
        const reply = payload.reply.slice(0,1800);
        const answerSource = 'answerSource' in payload && typeof payload.answerSource === 'string'
          ? payload.answerSource : 'private-desktop-model';
        add(answerSource === 'private-desktop-model' ? 'ollama' : 'local', reply); speak(reply);
        setStatus(answerSource === 'private-desktop-model'
          ? 'Answered by your private Compass model. Independently verify financial claims.'
          : answerSource === 'private-assistant-shortcut'
            ? 'Market Compass answered your greeting locally without accessing financial records.'
            : answerSource === 'official-luno-api'
              ? 'Read-only Luno source checked. Balances require verified, current API data.'
              : 'Answered by a private, read-only assistant function.');
      }
      // Only retire a pending offline question after the authenticated bridge
      // has returned a strictly validated successful read-only response.
      if (queuedId) onRemoveQueuedReadOnlyQuestion(queuedId);
    } catch (error) {
      if (messageSerial.current !== id) return;
      if (controller.signal.aborted) {
        // An unusually slow local model is not proof that the private
        // network/session is disconnected. Preserve encrypted credentials and
        // let the owner retry deliberately instead of silently resending.
        setStatus('Compass exceeded the 130-second response limit. The connection is retained; retry manually.');
        add('local', 'Compass took too long to answer on the private desktop. No action was executed. Please retry when the model is ready.');
        return;
      }
      if(useTailnet){setPersonalTailnetSession(null);setTailnetRetryNonce(n=>n+1);}
      else{setConnection('offline');setConnectionMessage(`Desktop unavailable: ${explainError(error)}. Reconnection will be retried automatically.`);}
      add('local', 'The desktop AI is temporarily unavailable. Offline questions about your saved debt plan and markets still work.');
    } finally {
      window.clearTimeout(timer);
      if(activeGeneration.current?.id===id)activeGeneration.current=null;
      if(messageSerial.current===id){setProvisional('');setBusy(false);}
    }
  }

  function submit(raw: string) {
    const question = raw.trim();
    if (!question || question.length > 500 || busy || activeGeneration.current) return;
    const intake=parseTransactionEntry(stripCompassWakeWord(question));
    if(intake&&recordingReview&&!window.confirm('Replace the current transaction review? Existing ledger entries will not be removed.'))return;
    const id = ++messageSerial.current;
    setQuery(''); setStatus('');
    add('owner', question);
    setLastAgent(null);
    // Explicit ledger intake has priority over Personal shortcuts, retrieval,
    // the desktop model, and offline question queuing in both editions.
    if(intake){
      setRecordingReview({id,intake});
      const reply='Review the new income and expense entries below. Record reviewed entries to add them to this device ledger. No historical statement lookup or model request was made.';
      add('local',reply);speak(reply);return;
    }
    // Exact, explicit device requests are local routing choices, not arbitrary
    // commands sent to a model or unauthenticated network scanners.
    const deviceCommand=!financeEdition&&publicPagesEdition?
      interpretPersonalDeviceCommand(question):null;
    if(deviceCommand){
      let message='';
      if(deviceCommand.kind==='list'){
        message=tailnetDevices.length
          ?'Approved Compass Core devices: '+tailnetDevices.map(device=>
            device.name+' ('+(tailnetConnected&&personalTailnetSession?.origin===device.origin
              ?'connected':deviceStatuses[device.origin]==='ready'
                ?'private AI ready':deviceStatuses[device.origin]==='model-unavailable'?'gateway reachable; model unavailable':deviceStatuses[device.origin]==='unreachable'
                  ?'unreachable or not authorized':'not yet checked')+')').join(', ')+
            '. Say Connect to HYPRBOX, Connect to HYPRSLAP, or Use automatic failover.'
          :'No approved Compass Core devices are configured.';
      }else if(deviceCommand.kind==='reject'){
        message='Only approved HYPRBOX and HYPRSLAP private AI endpoints can be selected. '+
          'Compass cannot scan arbitrary local devices or connect without authorization.';
      }else{
        const allowed=selectPersonalDevice(deviceCommand.choice);
        message=allowed
          ?deviceCommand.choice==='auto'
            ?'Automatic private AI failover selected. I will use the first authorized ready device.'
            :'Attempting an authorized private AI connection to '+
              (tailnetDevices.find(x=>x.id===deviceCommand.choice)?.name||'the selected device')+
              '. It is not connected until the model responds.'
          :'That device is not available to select, or the current AI request is still running.';
      }
      add('local',message);setStatus(message);speak(message);return;
    }
    // Jarvis's browser-safe shortcuts are deterministic and never invoke
    // server-side desktop actions. The user must explicitly tap an external link.
    const personal = !financeEdition ? interpretJarvisPersonalCommand(question) : null;
    if(personal){
      add('local', personal.text,personal.kind==='link'?{url:personal.url,label:personal.label}:undefined);
      speak(personal.text);
      return;
    }
    const cleanQuestion=stripCompassWakeWord(question);
    const result = interpretCompassCommand(cleanQuestion, context);
    // Safeguards and navigation remain local, but a private Luno balance must
    // not be confused with a historical cryptocurrency market candle.
    const asksLiveWallet = /\b(luno|crypto|wallet|bitcoin|ethereum|solana)\b/i.test(question) &&
      /\b(balance|holdings|available|portfolio|how much|current|currently|have|own)\b/i.test(question);
    const asksPublicResearch = /^(?:search public (?:reference|information|info)|research (?:public )?(?:topic|information)|search wikipedia for)\b/i.test(question);
    // Navigation and non-negotiable payment/trading refusals remain local even
    // with Agent mode enabled: a model must never override these guards.
    const localSafetyRefusal = result.type === 'answer' &&
      result.reply.startsWith('I cannot transfer money');
    // Agent mode stays enabled. Verified local intent matches avoid an
    // unnecessary HYPRBOX round trip, without answering live/source requests.
    const instant=connected&&!asksLiveWallet&&!asksPublicResearch&&canAnswerInstantly(cleanQuestion,result);
    if(instant){
      add('local',result.reply);
      setStatus('Instant · entered or cached device data · no model request');
      speak(result.reply);return;
    }
    if (result.type === 'navigate' || localSafetyRefusal ||
      result.source === 'local-transaction-preview' ||
      result.source === 'local-finance-documents' ||
      result.source === 'local-owner-budget' ||
      ((!agentMode || !connected) && result.type !== 'unknown' &&
      !(!connected && result.needsHistoricalSources) &&
      !(connected && (result.needsHistoricalSources || asksLiveWallet || asksPublicResearch)))) {
      add('local', result.reply); speak(result.reply);
      if (result.destination) onNavigate(result.destination);
      return;
    }
    if (!connected) {
      if(isReadOnlyOfflineQuestion(question)){
        try{
          onQueueReadOnlyQuestion(question);
          const saved='Read-only question placed in your unlocked encrypted workspace. Check that the encrypted vault auto-save finishes. It will NOT contact HYPRBOX until your device reconnects and you tap Send now. Safari cannot deliver requests while truly offline.';
          add('local',saved);setStatus('Queued locally · not sent or scheduled.');speak(saved);
        }catch(e){
          const msg=e instanceof Error?e.message:'Could not queue this request.';
          add('local',msg);setStatus(msg);
        }
      }else{
        const msg='Offline, I can only queue short read-only questions. I cannot execute, schedule, or queue actions that change money, files or devices. Try “Review my budget” or “Explain my debts”.';
        add('local',msg);setStatus(msg);
      }
      return;
    }
    setBusy(true);
    void askDesktop(question, id);
  }
  sendRef.current = submit;

  function sendPendingQuestion(item:QueuedReadOnlyQuestion){
    if(busy||activeGeneration.current||!connected||!eligibleToSendQueuedQuestion(item)){
      setStatus('A queued question can be sent only while the private HYPRBOX connection is live and the question is under seven days old.');
      return;
    }
    if(!window.confirm('Send this saved read-only question to your authenticated HYPRBOX agent now? It cannot make payments, run commands, edit records or control devices.'))return;
    const id=++messageSerial.current;
    setLastAgent(null);setBusy(true);add('owner',item.question);
    void askDesktop(item.question,id,item.id);
  }
  const reviewedQueue=queuedReadOnlyQuestions.map(validateQueuedQuestion)
    .filter((x):x is QueuedReadOnlyQuestion=>x!==null);

  function startMic(hold = false) {
    if (busy || microphone.current) return false;
    if (!financeEdition && query.trim()) { setStatus('Send or clear the existing draft before dictating.'); return false; }
    const win = window as RecognitionWindow;
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      setStatus('Use keyboard dictation or type a question.');
      return false;
    }
    try {
      if (voiceAvailable()) window.speechSynthesis.cancel();
      const recognition = new Ctor();
      if (!financeEdition) {
        if (typeof recognition.processLocally !== 'boolean') {
          setStatus('On-device dictation is unavailable in this browser. You can still type a question.');
          return false;
        }
        recognition.processLocally = true;
      }
      recognition.lang = 'en-ZA';
      recognition.interimResults = false;
      recognition.continuous = hold;
      recognition.maxAlternatives = 1;
      let transcript = '';
      recognition.onresult = event => {
        if (microphone.current !== recognition) return;
        const spoken = Array.from(event.results)
          .filter(result => result.isFinal)
          .map(result => result[0]?.transcript ?? '').join(' ').trim();
        if (!spoken) return;
        if (financeEdition) {
          setQuery(spoken);
          sendRef.current(spoken);
        } else {
          transcript = spoken.slice(0, 500);
        }
      };
      recognition.onerror = err => {
        if (microphone.current !== recognition) return;
        microphone.current = null;
        setListening(false);
        const explanation: Record<string, string> = {
          'not-allowed': 'Microphone permission denied. Check your browser or device settings.',
          'service-not-allowed': 'Browser speech services are blocked. Try your device keyboard.',
          network: financeEdition
            ? 'Browser speech recognition may require internet. Typed commands remain available.'
            : 'On-device recognition could not start. You can still type a question.',
          'language-not-supported': 'On-device recognition needs an installed language pack. You can still type a question.',
          'no-speech': 'No speech detected. Try again.',
        };
        setStatus(explanation[err.error] ?? 'Speech recognition is unavailable.');
      };
      recognition.onend = () => {
        if (microphone.current !== recognition) return;
        microphone.current = null;
        setListening(false);
        if (transcript) {
          setQuery(transcript);
          setStatus('Review your transcript before sending.');
        } else {
          setStatus(current => (current.startsWith('Listening') || current === 'Finishing transcription.') ? 'Microphone off.' : current);
        }
      };
      microphone.current = recognition;
      recognition.start();
      setListening(true);
      setStatus(financeEdition ? 'Listening. Browser speech recognition may use an external service.' : 'Listening on this device.');
      return true;
    } catch (err) {
      microphone.current = null;
      setListening(false);
      setStatus(explainError(err));
      return false;
    }
  }

  function cancelMic() {
    const recognition = microphone.current;
    if (!recognition) return;
    microphone.current = null;
    try { recognition.abort(); } catch { /* Browser already ended the capture. */ }
    setListening(false);
    setStatus('Recording cancelled.');
  }

  function finishMic() {
    const recognition = microphone.current;
    if (!recognition) return;
    try {
      recognition.stop();
      setStatus('Finishing transcription.');
    } catch {
      cancelMic();
    }
  }

  function toggleMic() {
    if (microphone.current) finishMic();
    else startMic();
  }

  const micControls = useRef({ startMic, cancelMic, finishMic });
  micControls.current = { startMic, cancelMic, finishMic };

  useEffect(() => {
    if (financeEdition || !recognitionSupported) return;
    let held = false;
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && microphone.current) {
        held = false;
        micControls.current.cancelMic();
        return;
      }
      if (event.code !== 'Space' || !event.altKey || !event.shiftKey ||
          event.ctrlKey || event.metaKey || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat && !held) held = micControls.current.startMic(true);
    };
    const keyUp = (event: KeyboardEvent) => {
      if (!held || !['Space', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) return;
      held = false;
      micControls.current.finishMic();
    };
    const blur = () => {
      held = false;
      if (microphone.current) micControls.current.cancelMic();
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', blur);
    };
  }, [financeEdition, recognitionSupported]);

  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!busy && query.trim()) submit(query);
  }

  const [optionsOpen,setOptionsOpen]=useState(false);
  const optionsTrigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!optionsOpen)return;
    const onEscape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){setOptionsOpen(false);optionsTrigger.current?.focus();}
    };
    window.addEventListener('keydown',onEscape);
    return ()=>window.removeEventListener('keydown',onEscape);
  },[optionsOpen]);

  const sendFromOptions=(idea:string)=>{setOptionsOpen(false);submit(idea);};
  const importFromOptions=()=>{setOptionsOpen(false);if(onImportDocuments)onImportDocuments();else onNavigate('/expenses');};
  const showOptionDetails=(selector:string)=>{
    const advanced=document.querySelector<HTMLDetailsElement>('.mc-chat-advanced');
    if(advanced)advanced.open=true;
    const section=document.querySelector<HTMLDetailsElement>(selector);
    if(!section)return;
    section.open=true;
    window.requestAnimationFrame(()=>section.scrollIntoView({behavior:'smooth',block:'nearest'}));
  };
  const runCompassAction=(id:CompassActionId)=>{
    // Interface checks are not authorization: the gateway enforces edition scope.
    if(currentAssistantEdition()==='finance'&&isPersonalOnlyAction(id))return;
    const go=(href:string)=>{setOptionsOpen(false);onNavigate(href);};
    switch(id){
      case 'vault':
        go('/');
        window.requestAnimationFrame(()=>{
          const el=document.getElementById('mc-backup-controls') as HTMLDetailsElement|null;
          if(el){el.open=true;el.scrollIntoView({behavior:'smooth',block:'start'});}
        });
        break;
      case 'document':
      case 'scan-files': importFromOptions();break;
      case 'scan-payments':
      case 'spend-review': go('/expenses');break;
      case 'debt-plan':go('/debt');break;
      case 'markets':go('/markets');break;
      case 'source-status':showOptionDetails('details[aria-label="Private financial sources"]');break;
      case 'memory':showOptionDetails('details[aria-label="Encrypted desktop conversation memory"]');break;
      case 'tasks':showOptionDetails('details[aria-label="Encrypted Personal task planner"]');break;
      case 'research':showOptionDetails('details[aria-label="Compass Personal productivity tools"]');break;
      case 'devices':{
        const advanced=document.querySelector<HTMLDetailsElement>('.mc-chat-advanced');
        if(advanced)advanced.open=true;
        const section=Array.from(document.querySelectorAll<HTMLDetailsElement>('details'))
          .find(el=>el.querySelector('summary')?.textContent?.includes('Devices & private AI'));
        if(section){section.open=true;window.requestAnimationFrame(()=>section.scrollIntoView({behavior:'smooth',block:'nearest'}));}
        break;
      }
      case 'voice':{
        const advanced=document.querySelector<HTMLDetailsElement>('.mc-chat-advanced');
        if(advanced)advanced.open=true;
        document.querySelector('[aria-label="Compass voice controls"]')
          ?.scrollIntoView({behavior:'smooth',block:'nearest'});
        break;
      }
      case 'permissions':showOptionDetails('details[aria-label="AI safety and permissions"]');break;
    }
  };


  return <div className="mc-assistant flex min-h-0 min-w-0 max-w-full flex-col gap-0 lg:gap-2" data-testid="voice-assistant">
    {/* Same app bar as every other route: mint squircle brand mark, title with a
        status line beneath it, and a control on the right. Keep the geometry in
        step with .mc-mobile-header (58px + the 10px band) so the dark region
        does not change height when switching tabs. */}
    <section className="flex items-center gap-3 rounded-none bg-[#0b1620] px-3.5 py-1.5 text-white lg:rounded-[15px]" aria-label="Compass model connection">
      <span className="fin-brandmark grid h-10 w-10 shrink-0 place-items-center" aria-hidden="true"><BrainCircuit size={19}/></span>
      <span className="min-w-0 flex-1">
        <span className="fin-hdr-title block truncate">{financeEdition?'Compass Advisor':'Compass Personal'}</span>
        <span role="status" aria-live="polite" className="fin-hdr-meta" title={connected?'Compass connected':connectionMessage||'Compass private AI connection status'}>
          <span className={connected?'fin-hdr-dot is-online':'fin-hdr-dot is-offline'} aria-hidden="true"/>
          <span className="min-w-0 max-w-[52vw] truncate sm:max-w-none">{connected?'Connected':modelUnavailable?'Private gateway reachable · model unavailable':connection==='checking'||(tailnetConnectHosts.length>0&&personalTailnetStatus==='checking')?'Connecting':'Private link unavailable'}</span>
        </span>
      </span>
      <button ref={optionsTrigger} type="button" aria-label="Toggle Compass tools" aria-controls="mc-chat-tools-drawer" aria-expanded={optionsOpen} onClick={()=>setOptionsOpen(open=>!open)}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white/10 active:bg-white/20"><LockKeyhole size={18}/></button>
    </section>

    <section className="mc-chat-panel flex min-h-0 flex-1 flex-col overflow-hidden border-0 bg-card lg:rounded-[18px] lg:border lg:border-border lg:shadow-sm" aria-label="AI chat interface">
      <div className="flex min-h-10 items-center justify-between border-b border-border px-3 py-2">
        <h2 className="text-[13px] font-bold">Conversation</h2>
        <span className="flex items-center gap-1 text-[10px] text-muted-foreground"><ShieldCheck size={13} aria-hidden="true"/> Agent on · read only</span>
      </div>
      <div ref={chatLog} className="mc-chat-log min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3 sm:p-4" role="log" aria-live="polite" aria-label="AI conversation">
        {cashflowReview&&<section aria-label="Cash-flow review from Spend" className="mc-cashflow-review rounded-2xl border border-primary/25 bg-primary/5 p-3.5 text-[12px] leading-5">
          <h3 className="text-[13px] font-bold">Cash-flow review from Spend</h3>
          <p className="mt-2 whitespace-pre-line">{describeLocalCashflowReview(context)}</p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {connected
              ? settings.shareFinancialContext
                ? 'Private Compass is connected. Your question is prepared below. If you tap Send, Compass may use the approved aggregate figures you allowed it to see.'
                : 'Private Compass is connected, but financial-context sharing is off. Turn it on in Compass tools before sending if you want advice based on these totals.'
              : 'Private AI is not connected on this iPhone. This is a local, read-only summary, not an AI-generated recommendation. Your prepared question remains below until you choose to send it.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="min-h-10 rounded-xl border border-border bg-background px-3 text-[11px] font-semibold" onClick={()=>onNavigate('/expenses')}>Back to Spend</button>
            {!connected&&<button type="button" className="min-h-10 rounded-xl border border-primary/30 bg-background px-3 text-[11px] font-semibold" onClick={()=>{
              setOptionsOpen(true);
              window.requestAnimationFrame(()=>{
                const advanced=document.querySelector<HTMLDetailsElement>('.mc-chat-advanced');
                if(advanced)advanced.open=true;
              });
            }}>Private connection options</button>}
          </div>
        </section>}
        {messages.length===0 && !busy && <p className="rounded-xl bg-muted/55 px-3 py-3 text-[12px] leading-5 text-muted-foreground">Conversation cleared. Ask a new question below.</p>}
        {messages.filter(message=>!(cashflowReview&&message.id==='welcome')).map(message => <div key={message.id} className={`flex ${message.source === 'owner' ? 'justify-end' : 'justify-start'}`}>
          <div className={`mc-chat-bubble max-w-[90%] break-words rounded-[16px] px-3.5 py-2.5 text-[13px] leading-[1.6] sm:max-w-[85%] ${message.source === 'owner' ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted/70 text-foreground'}`}>
            {message.source === 'ollama' && <span className="mc-response-label mb-1 block text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground">Compass · Private desktop</span>}
            {message.source === 'agent' && <span className="mc-response-label mb-1 block text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground" title="Compass · Private desktop · Read-only agent">Compass · Private desktop · Agent</span>}
            <AssistantMessageText text={message.text}/>
            {message.link && <a href={message.link.url} target="_blank" rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-10 items-center rounded-xl border border-primary/35 bg-background px-3 py-2 text-[12px] font-semibold text-primary underline-offset-4 hover:underline"
              aria-label={message.link.label}>{message.link.label}</a>}
          </div>
        </div>)}
        {(messages.length===0 || (messages.length===1 && messages[0].id==='welcome')) && !busy && !cashflowReview &&
          <section className="fin-empty" aria-label="Example questions">
            <span className="fin-empty-icon"><CircleHelp size={22} aria-hidden="true"/></span>
            <h3>Start a conversation</h3>
            <p>{financeEdition
              ? 'Ask about your accounts, spending, debt or plan. Figures stay on this device unless you turn on sharing.'
              : 'Ask about plans, writing, research, markets or your finances. Tools stay read-only until you approve an action.'}</p>
            <div className="fin-empty-list">
              {examplePrompts.map(prompt => <button key={prompt} type="button" className="fin-prompt" onClick={()=>usePrompt(prompt)}>
                <ArrowRight size={14} aria-hidden="true"/><span className="min-w-0 flex-1">{prompt}</span>
              </button>)}
            </div>
          </section>}

        {recordingReview&&<TransactionEntryReview key={recordingReview.id} intake={recordingReview.intake}
          currency={recordingCurrency} region={recordingRegion} existing={recordingEntries} accounts={recordingAccounts} onCommit={onRecordEntries}
          onCancel={()=>setRecordingReview(null)}/>}
        {busy && <div className="rounded-[16px] bg-muted/75 px-4 py-3 text-[12px]">
          {provisional?<><span className="block text-[10px] font-semibold text-muted-foreground">Compass · provisional, not verified</span><p aria-live="off" className="whitespace-pre-wrap break-words">{provisional}</p></>:<p>{agentMode ? 'Checking approved read-only agent tools…' : 'Waiting for Compass…'}</p>}
          <button type="button" onClick={stopGeneration} className="mt-2 min-h-10 rounded-lg border border-border px-3 font-semibold" aria-label="Stop Compass response">Stop response</button>
        </div>}
        <div aria-hidden="true"/>
      </div>
    {optionsOpen&&(
        <section id="mc-chat-tools-drawer" role="region" aria-label="Compass actions drawer"
          className="mc-chat-actions-drawer" aria-live="off">
          <div className="mc-chat-drawer-heading flex min-h-11 items-center justify-between gap-2 border-b border-border px-3 py-1">
            <h3 className="text-[13px] font-bold">Compass tools</h3>
            <button type="button" aria-label="Close Compass actions" onClick={()=>setOptionsOpen(false)}
              className="grid h-10 w-10 place-items-center rounded-lg border border-border"><X size={18}/></button>
          </div>
          <CompassQuickActions edition={currentAssistantEdition()} onAction={runCompassAction}/>
          {currentAssistantEdition()==='personal'&&onApprovePersonalTask&&
            <PersonalTaskApproval draft={query} disabled={busy||listening} onApprove={onApprovePersonalTask}/>}
          {planEnabled&&<div className="px-3 py-2"><button type="button" onClick={()=>void previewCurrentPlan()} disabled={!query.trim()||busy||listening} aria-label="Preview current draft plan" className="min-h-10 w-full rounded-lg border border-border px-3 text-xs font-semibold disabled:opacity-40">Preview current draft plan</button><p className="mt-1 text-[10px] text-muted-foreground">Sends only your draft text to your private Core; no records are read or changed.</p></div>}
          <details className="mc-chat-advanced" aria-label="Additional Compass settings">
            <summary>Advanced settings, connections and history</summary>
            <div className="space-y-3 px-2 pb-3">
            <div className="rounded-xl bg-muted/40 p-3 text-[12px]">
              <p className="flex items-center gap-2 font-semibold" aria-label="Read-only agent mode always active"><ShieldCheck size={16}/> Agent mode on · up to 3 read-only tools</p>
              <details aria-label="AI safety and permissions" className="mt-2 text-[11px] text-muted-foreground"><summary className="min-h-8 cursor-pointer">Safety and permissions</summary>
                <p className="mt-1 leading-5">The assistant reviews approved sources. No transfers, payments or trades are executed. Sharing financial records with your private model requires separate permission.</p>
              </details>
            </div>
            <div role="group" aria-label="Compass voice controls" className="grid grid-cols-2 gap-2">
              <button type="button" aria-label={settings.speakReplies?'Turn off spoken replies':'Turn on spoken replies'} aria-pressed={settings.speakReplies}
                disabled={!speakingSupported} onClick={()=>{if(!speakingSupported)return;if(settings.speakReplies)window.speechSynthesis.cancel();onSettingsChange({...settings,speakReplies:!settings.speakReplies});}}
                className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-2 text-[12px] font-semibold disabled:opacity-40">
                {settings.speakReplies?<Speaker size={17}/>:<VolumeX size={17}/>} {settings.speakReplies?'Voice on':'Voice off'}
              </button>
              <button type="button" className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-2 text-[12px] font-semibold"
                onClick={()=>{stopGeneration();setMessages([]);setRecordingReview(null);setLastAgent(null);setStatus('Conversation cleared from page memory.');setOptionsOpen(false);}}>
                <X size={16}/> Clear chat
              </button>
            </div>
            {auxiliaryPanel&&<section aria-label="Additional Compass tools" className="space-y-3">{auxiliaryPanel}</section>}
      {reviewedQueue.length>0 && <section className="mx-3 mb-3 rounded-xl border border-border bg-muted/40 p-3" aria-label="Encrypted offline agent questions">
        <h3 className="text-[12px] font-bold">Offline questions · {reviewedQueue.length} pending</h3>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          Saved in this device's encrypted vault. No remote job has been created.
          Reconnect through the authorised private gateway, then explicitly review and send.
          Safari cannot guarantee background delivery when closed or without internet.
        </p>
        <div className="mt-3 space-y-2">
          {reviewedQueue.map(item=><div key={item.id} className="rounded-lg border border-border bg-background p-3">
            <p className="break-words text-[12px]">{item.question}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              Queued {new Date(item.createdAt).toLocaleString('en-ZA')} ·
              {eligibleToSendQueuedQuestion(item)?' awaiting manual send':' expired, not sendable'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={!connected||busy||!eligibleToSendQueuedQuestion(item)}
                onClick={()=>sendPendingQuestion(item)}
                className="min-h-10 rounded-lg border border-border px-3 text-[12px] font-semibold disabled:opacity-40">
                Send now · read-only
              </button>
              <button type="button"
                onClick={()=>{if(window.confirm('Remove this unsent offline question from this encrypted workspace?'))onRemoveQueuedReadOnlyQuestion(item.id);}}
                className="min-h-10 rounded-lg border border-border px-3 text-[12px] font-semibold">
                Remove
              </button>
            </div>
          </div>)}
        </div>
      </section>}
      {lastAgent && (
        <section className="mx-3 mb-3 rounded-xl border border-border bg-muted/35 p-3" aria-label="Agent execution trace">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12px] font-bold">Agent read-only tool trace</h3>
            <span className="text-[11px] text-muted-foreground">{lastAgent.steps}/{lastAgent.maxSteps} checks</span>
          </div>
          {lastAgent.trace.length ? <ul className="mt-2 space-y-2 text-[11px] text-muted-foreground">
            {lastAgent.trace.map((item,index)=><li key={item.tool+index}>
              <span>{item.label} · {item.status === 'ok' ? 'Read only' : 'No verified data available'}</span>
              {item.status !== 'ok' && typeof lastAgent.results?.[item.tool]?.reason === 'string' && (
                <p className="mt-1 text-[11px] leading-5">{lastAgent.results[item.tool].reason}</p>
              )}
            </li>)}
          </ul> : <p className="mt-2 text-[11px] text-muted-foreground">No private financial tool was accessed. This request only created a review draft.</p>}
          {lastAgent.approval && <div className="mt-3 rounded-lg border border-border bg-background p-3 text-[12px]">
            <strong>{lastAgent.approval.status === 'blocked' ? 'Execution blocked' : 'Action proposal · review only'}</strong>
            <p className="mt-1 leading-5">{lastAgent.approval.description}</p>
            {lastAgent.approval.nextStep && <p className="mt-1 text-muted-foreground">{lastAgent.approval.nextStep}</p>}
            <p className="mt-2 font-semibold text-muted-foreground">Not approved, not scheduled, not saved. No execution capability in Stage 1.</p>
          </div>}
          <p className="mt-2 text-[11px] text-muted-foreground">
            No workspace writes, trades, transfers or payments are available. Source figures may be historical or manually entered.
          </p>
        </section>
      )}

    <div className="mc-assistant-dock flex min-w-0 w-full flex-col items-stretch gap-3 pb-2" aria-label="AI tools and connections">
    <details className="mc-assistant-dock-card rounded-[20px] border border-border bg-card p-3 shadow-sm" aria-label="Encrypted desktop conversation memory"><summary className="cursor-pointer text-[13px] font-bold">Private memory</summary><div className="mt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-[14px] font-bold leading-5">Compact Vault · private memory</h2>
        <button type="button" className="min-h-10 rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40"
          disabled={!connected || memoryBusy} onClick={() => void readCompactMemory(false)}>
          <RefreshCw size={14} className="mr-1 inline"/> Refresh
        </button>
      </div>
      {memoryInfo?.enabled ? <div className="mt-3 text-[12px] leading-5 text-muted-foreground">
        <p><strong className="text-foreground">{memoryInfo.exchanges}</strong> saved conversations · <strong className="text-foreground">{memoryInfo.documents}</strong> archived files</p>
        <p>{memoryInfo.algorithm}. Encrypted archive: {(memoryInfo.archiveBytes / 1024).toFixed(1)} KB.</p>
        {memoryInfo.storageSavedPercent !== null && <p>Measured reduction versus stored JSON: {memoryInfo.storageSavedPercent}% (varies by contents).</p>}
        <p className="mt-1">The AI retrieves relevant history and documents. This does not retrain Qwen's model weights.</p>
      </div> : <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
        {connected ? 'Checking encrypted desktop memory. Update and restart HYPRBOX if unavailable.' : 'Connect your private desktop to access conversation memory.'}
      </p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={!connected || memoryBusy || !memoryInfo?.enabled}
          onClick={() => void readCompactMemory(true)} className="min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40">
          Load saved conversations
        </button>
        <button type="button" disabled={!connected || memoryBusy || !memoryInfo?.enabled}
          onClick={() => void changeCompactMemory('POST')} className="min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40">
          Archive desktop files securely
        </button>
        <button type="button" disabled={!connected || memoryBusy || !memoryInfo?.enabled}
          onClick={() => void changeCompactMemory('DELETE')} className="min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold text-destructive disabled:opacity-40">
          Forget stored history &amp; archive
        </button>
      </div>
      {memoryBusy && <p className="mt-2 text-[11px] text-muted-foreground">Processing encrypted desktop memory…</p>}
      {memoryError && <p role="status" className="mt-2 text-[11px] text-muted-foreground">{memoryError}</p>}
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
        For general topics, try: "search public info about compound interest." This searches public Wikipedia references only and sends no private financial context.
      </p>
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
        Offline read-only questions stay in this device's encrypted vault until you review and send them after reconnection. Only successful desktop AI conversations are stored on HYPRBOX.
        Archiving permitted local files is a separate action. Keys remain protected by Windows DPAPI.
        Compression is measured; no fixed ratio is guaranteed.
      </p>
    </div></details>

    <details className="mc-assistant-dock-card rounded-[20px] border border-border bg-card p-3 shadow-sm" aria-label="Private financial sources"><summary className="cursor-pointer text-[13px] font-bold">Financial sources</summary><div className="mt-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[14px] font-bold">My connected financial sources</h2>
        <button type="button" onClick={() => setSourceRefresh(n => n + 1)} disabled={!connected || sourceLoading}
          className="flex min-h-10 items-center gap-1.5 rounded-xl border border-border px-3 text-[12px] font-semibold disabled:opacity-40">
          <RefreshCw size={15}/> Refresh
        </button>
      </div>
      <details className="mt-3 rounded-xl border border-border bg-muted/35 px-3 py-3" aria-label="Bank connectivity and consent status">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-[12px] font-semibold">
          <span>Bank connections</span>
          <span className="rounded-full bg-background px-2.5 py-1 text-[10px] font-medium text-muted-foreground">
            {sourceInventory?.bankOAuthConnected ? 'Authorization reported · verify scope' : 'Not connected'}
          </span>
        </summary>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
          Direct bank feeds are not activated in this release. Partner-approved, account-scoped,
          read-only consent is required before transactions can be retrieved. No banking passwords
          or payment permissions should be entered into this app.
        </p>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
          Planned: provider approval, consent expiry and revocation, dated sync, duplicate checks,
          and explicit review before saving transactions. Missing bank data is unknown, not R0.
        </p>
        <button type="button" onClick={importFromOptions}
          className="mt-3 min-h-11 rounded-xl border border-border bg-background px-3 text-[12px] font-semibold">
          Import a statement now <ArrowRight size={13} className="ml-1 inline"/>
        </button>
      </details>
      {sourceLoading && <p className="mt-3 text-[12px] text-muted-foreground">Reading the private source inventory…</p>}
      <OwnerBudgetPanel view={ownerBudget} connected={connected} available={ownerBudgetAvailable}/>
      {sourceHealth ? <div className="mt-3 rounded-xl border border-border p-3" aria-label="Financial source freshness">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[12px] font-semibold">Source freshness · read only</h3>
          <span className="text-[11px] text-muted-foreground">Checked {sourceHealth.checkedAt.slice(0,16).replace('T',' ')} UTC</span>
        </div>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
          These are dated local records, not live bank feeds or verified spendable cash.
          {connected ? ' Source metadata was refreshed from HYPRBOX.' : ' HYPRBOX is offline; this is the last retrieved snapshot.'}
        </p>
        <ul className="mt-3 space-y-2">
          {sourceHealth.sources.map(source => <li key={source.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-b border-border/50 pb-2 last:border-0 last:pb-0">
            <span className="text-[12px] font-medium">{sourceLabels[source.id]}</span>
            <span className="text-[11px] font-semibold">{statusLabels[source.status]}</span>
            <span className="w-full text-[11px] text-muted-foreground">
              {source.recordCount} {source.recordCount===1 ? 'record' : 'records'}
              {' · '}Recorded {source.lastRecordedAt || 'date unavailable'}
              {source.ageDays !== null ? ' · '+source.ageDays+' days ago' : ''}
              {' · Not bank-verified'}
            </span>
          </li>)}
        </ul>
        {sourceHealth.warningCount>0 && <p className="mt-2 text-[11px] text-muted-foreground">
          {sourceHealth.warningCount} local import warnings; review source files on HYPRBOX.
        </p>}
        <p className="mt-3 text-[11px] font-medium">Live bank connections: not configured.</p>
      </div> : sourceInventory ? <p className="mt-3 text-[11px] text-muted-foreground">
        This bridge has not supplied the source-freshness report yet. Inventory counts below are not evidence of current balances.
      </p> : null}

      {sourceInventory&&<p className="mt-3 rounded-xl border border-border bg-muted/35 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
        The counts below describe HYPRBOX desktop source folders only. This device's encrypted vault is separate: it contains {context.accounts.length} entered debt account(s) and {context.localFinanceDocuments?.length??0} saved document(s). A missing desktop source does not mean your phone records are missing. No automatic syncing occurs.
      </p>}
      {sourceInventory ? <div className="mt-3 space-y-2 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Financial Advisor documents</span><strong>{sourceInventory.documentSources.length} local files</strong></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Historic baseline</span><strong>{sourceInventory.historicalSnapshotDate ?? 'Not found'}</strong></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Accounts entered on desktop</span><strong>{sourceInventory.savedAccountEntries} · unverified</strong></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Imported bank statements</span><strong>{sourceInventory.statements} files · {sourceInventory.transactions} entries</strong></div>
        {sourceInventory.latestStatementDate && <p className="text-[11px] text-muted-foreground">Latest imported statement transaction: {sourceInventory.latestStatementDate}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Exported financial emails</span><strong>{sourceInventory.emailExports} messages</strong></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>Direct bank authorization</span><strong>{sourceInventory.bankOAuthConnected ? 'Authorized provider' : 'Not connected'}</strong></div>
        {sourceInventory.missing.length>0 && <details className="rounded-xl bg-muted/70 p-3">
          <summary className="cursor-pointer text-[12px] font-semibold">Missing data sources ({sourceInventory.missing.length})</summary>
          <div className="mt-2 space-y-1 text-[11px] leading-5 text-muted-foreground">{sourceInventory.missing.map(item=><p key={item}>{item}</p>)}</div>
        </details>}
        {sourceInventory.warnings.length>0 && <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-[12px] font-semibold">Source import warnings ({sourceInventory.warnings.length})</summary>
          <div className="mt-2 space-y-1 text-[11px] leading-5 text-muted-foreground">{sourceInventory.warnings.slice(0,8).map((w,i)=><p key={i}>{w}</p>)}</div>
        </details>}
      </div> : !connected ? <p className="mt-3 text-[12px] leading-5 text-muted-foreground">The desktop must be connected to show which records it has. Local commands remain available offline.</p>
        : <p className="mt-3 text-[12px] leading-5 text-muted-foreground">No source inventory has been received yet.</p>}
      {luno && <div className="mt-3 rounded-xl border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2 text-[12px]"><strong>Luno · official read-only API</strong>
          <span className="text-[11px] text-muted-foreground">{luno.connected ? 'Read-only linked' : 'Not linked'}</span></div>
        {luno.connected && luno.wallets ? <div className="mt-2 space-y-1 text-[12px]">
          {luno.wallets.length===0 ? <p>No wallet assets reported by Luno.</p> :
            luno.wallets.map((w,i)=><div key={i} className="flex justify-between gap-2"><span>{w.asset}</span><strong>{w.available.toLocaleString(undefined,{maximumFractionDigits:8})} {w.currencyUnit} available</strong></div>)}
          <p className="mt-2 text-[11px] leading-5 text-muted-foreground">Fetched {luno.retrievedAt || 'recently'} · Native asset quantities, not rand valuations. No trades or transfers.</p>
        </div> : <p className="mt-2 text-[11px] text-muted-foreground">{luno.reason || 'To link, configure an official read-only key on your desktop.'}</p>}
      </div>}
      {sourceError && <p role="status" className="mt-3 text-[11px] leading-5 text-muted-foreground">{sourceError}</p>}
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">Statements and exported emails are read only from your private desktop. To connect a bank account directly, use an approved bank-data provider; never enter your banking password or full card information here. Historical documents are not live balances.</p>
    </div></details>

    <FinanceFocusDeck onAsk={sendFromOptions} onImportDocuments={importFromOptions}/>
    {!financeEdition&&<PersonalToolDeck onAsk={sendFromOptions} onImportDocuments={importFromOptions}/>}
    <details className="mc-assistant-dock-card rounded-[20px] border border-border bg-card p-3 shadow-sm"><summary className="cursor-pointer text-[13px] font-bold">Suggested questions</summary><div className="mt-2">
      <h2 className="text-[13px] font-semibold">Try asking</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {(financeEdition?financeIdeas:[...new Set([...personalIdeas,...financeIdeas])]).map(idea => <button key={idea} type="button" onClick={()=>sendFromOptions(idea)} disabled={busy}
          className="min-h-11 rounded-xl border border-border bg-background px-3 py-2 text-left text-[12px] font-medium disabled:opacity-40">
          {idea}<ArrowRight size={13} className="ml-1 inline"/>
        </button>)}
      </div>
      <p className="mt-3 flex items-start gap-2 text-[11px] leading-5 text-muted-foreground"><ShieldCheck size={15} className="mt-0.5 shrink-0"/>Offline answers use your unlocked vault. Conversation messages are only held in page memory. Bank figures are not independently verified.</p>
    </div></details>

    <details className="mc-assistant-dock-card rounded-[20px] border border-border bg-card p-3 shadow-sm">
      <summary className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold"><LockKeyhole size={17} className="text-primary"/> {financeEdition?'Compass AI · saved connection':'Devices & private AI'}
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">{connected ? 'Connected' : settings.enabled ? 'Auto reconnect' : 'Set up once'}</span>
      </summary>
      <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
        Compass Personal connects automatically through the pinned Tailscale Serve address when HYPRBOX is online and this device is joined to the tailnet. Agent mode is always active. Legacy manual connections are retained for migration.
      </p>
      {!financeEdition&&publicPagesEdition&&<section aria-label="Approved Compass Core devices"
        className="mt-3 space-y-2 rounded-xl border border-border bg-muted/25 p-3">
        <h3 className="text-[12px] font-bold">Devices on Compass Core</h3>
        <p className="text-[11px] leading-5 text-muted-foreground">
          Only preapproved private AI nodes are listed, not every device on your LAN.
          Your iPhone must join the owner-authorized Tailscale network.
          Selecting a device never grants control of its files or settings.
        </p>
        <button type="button" disabled={busy||tailnetDevices.length===0}
          aria-pressed={deviceChoice==='auto'}
          onClick={()=>selectPersonalDevice('auto')}
          className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-left text-[12px] font-semibold disabled:opacity-40">
          Automatic: prefer a ready, responsive approved device {deviceChoice==='auto'?'(selected)':''}
        </button>
        {tailnetDevices.map(device=><div key={device.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3">
          <div className="min-w-0 flex-1">
            <strong className="block break-words text-[12px]">{device.name} ? {device.role}</strong>
            <span role="status" className="mt-1 block text-[11px] text-muted-foreground">
              {tailnetConnected&&personalTailnetSession?.origin===device.origin
                ?'Connected and model verified'
                :deviceStatuses[device.origin]==='ready'?'Private AI ready; not selected':deviceStatuses[device.origin]==='model-unavailable'?'Private gateway reachable; model unavailable'
                  :deviceStatuses[device.origin]==='unreachable'
                    ?'Unreachable, offline or access denied':'Checking private availability'}
            </span>
          </div>
          <button type="button" disabled={busy} aria-pressed={deviceChoice===device.id}
            onClick={()=>selectPersonalDevice(device.id)}
            className="min-h-11 rounded-xl border border-primary/30 bg-primary/10 px-3 text-[11px] font-bold text-primary disabled:opacity-40">
            {deviceChoice===device.id?'Selected':'Connect'}
          </button>
        </div>)}
        <button type="button" onClick={()=>setDeviceProbeNonce(n=>n+1)}
          className="min-h-10 rounded-xl border border-border px-3 text-[11px] font-semibold">
          Check device status
        </button>
      </section>}
      {!financeEdition && publicPagesEdition && <p role="status" className="mt-2 text-[12px] leading-5 text-muted-foreground">
        {tailnetConnected?'Private Personal agent connected through Tailscale.':personalTailnetStatus==='model-unavailable'?'The private gateway is reachable, but its model is unavailable. Offline commands still work.':preferredTailnet?'Private model needs an owner-authorized Tailscale connection on this iPhone. Internet access alone is not enough. Reconnection retries when the private network becomes reachable.':'Tailscale host provisioning pending. The original PWA remains usable offline.'}
      </p>}
      <div role="status" className="mt-3 rounded-xl bg-muted/70 p-3 text-[12px] leading-5">
        <div className="flex items-center gap-2 font-semibold"><span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : connection === 'checking' ? 'bg-amber-500' : 'bg-muted-foreground'}`}/>
          {connected ? 'Desktop model available' : connection === 'checking' ? 'Checking desktop…' : modelUnavailable ? 'Private gateway reachable · model unavailable' : settings.enabled ? 'Desktop temporarily unavailable' : 'Desktop connection not active'}
        </div>
        {connectionMessage && <p className="mt-1 text-muted-foreground">{connectionMessage}</p>}
      </div>
      {publicPagesEdition && (
        <p role="note" className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] leading-5">
          <strong>This is Compass Personal, the original GitHub Pages PWA ({window.location.hostname}).</strong>
          {' '}Compass automatically uses HYPRBOX over private Tailscale Serve when its approved HTTPS address is configured and your device joins the tailnet. No model operator token is included in this public app. A legacy manual token connection remains available below for compatibility.
          {' '}You can install this PWA from your browser's Install app menu. The private ngrok PWA has a different encrypted vault; export a password-encrypted backup before moving any records.
        </p>
      )}
      {tailnetSameOrigin && (
        <p role="note" className="mt-3 rounded-xl border border-primary/25 bg-primary/5 p-3 text-[12px] leading-5">
          This app is running on your private Tailscale host: <strong>{window.location.hostname}</strong>.
          {' '}Use this same HTTPS origin for the desktop AI connection.
          {privateTailnetOrigin(host) !== tailnetSameOrigin && ' Tap “Use this Tailscale address for AI” below to save it without changing your token.'}
        </p>
      )}
      <label className="mt-4 block text-[12px] font-semibold">Private AI HTTPS URL (Tailscale Serve)
        <input type="url" value={host} onChange={e=>setHost(e.target.value)}
          onBlur={() => {const url=privateTailnetOrigin(host); if(url)setHost(url+'/');}}
          placeholder="https://desktop.your-tailnet.ts.net/"
          className="mt-1 h-12 w-full rounded-xl border border-input bg-background px-3 text-[16px] font-normal"/>
      </label>
      {tailnetSameOrigin && privateTailnetOrigin(host) !== tailnetSameOrigin && (
        <button type="button" onClick={() => saveConnection(tailnetSameOrigin)}
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 text-[12px] font-semibold text-primary">
          <ShieldCheck size={16}/> Use this Tailscale address for AI
        </button>
      )}
      <label className="mt-3 block text-[12px] font-semibold">Desktop AI token · encrypted in vault
        <input type="password" autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)}
          placeholder="Paste the separate 48+ character desktop token"
          className="mt-1 h-12 w-full rounded-xl border border-input bg-background px-3 text-[16px] font-normal"/>
      </label>
      <label className="mt-3 flex min-h-11 items-center gap-3 text-[12px]">
        <input type="checkbox" checked={shareFinancialContext} onChange={e=>setShareFinancialContext(e.target.checked)}/>
        Share entered financial figures with my own desktop when asking open-ended questions
      </label>
      {settings.shareFinancialContext&&<label className="mt-2 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={shareDocumentFacts} onChange={e=>setShareDocumentFacts(e.target.checked)}/>
        Include historical document figures when I ask about my documents this session
      </label>}
      <button type="button" onClick={() => saveConnection()}
        className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-semibold text-primary-foreground">
        <RefreshCw size={17}/> Save &amp; reconnect automatically
      </button>
      {formError && <p role="alert" className="mt-2 rounded-lg bg-destructive/10 p-3 text-[12px] text-destructive">{formError}</p>}
      {settings.enabled ? <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setReconnectNonce(n => n + 1)} className="col-span-2 min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold"><RefreshCw size={14} className="mr-1 inline"/> Check connection now</button>
        <button type="button" onClick={pauseConnection} className="min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold">Pause connection</button>
        <button type="button" onClick={forgetConnection} className="min-h-11 rounded-xl border border-border px-3 text-[12px] font-semibold">Forget credentials</button>
      </div> : settings.url ? <button type="button" onClick={()=>onSettingsChange({...settings, enabled:true})} className="mt-2 min-h-11 w-full rounded-xl border border-border px-3 text-[12px] font-semibold">Resume automatic connection</button> : null}
      <p className="mt-3 flex items-start gap-2 text-[11px] leading-5 text-muted-foreground">
        <CircleHelp size={14} className="mt-0.5 shrink-0"/>
        Your separate AI token is stored in the password-encrypted workspace and included in encrypted backups. It is not sent to GitHub or kept in plaintext localStorage. Unlocking is still required; a browser cannot run the private model or continuously listen in the background when closed.
      </p>
    </details>
    </div>
            </div>
          </details>
        </section>
    )}
      <div className="mc-chat-composer-wrap border-t border-border p-3">
        {!financeEdition && <WindowContext disabled={busy || listening} remaining={500-query.length-(query ? 1 : 0)}
          append={text => setQuery(current => {
            const draft = current ? current + '\n' + text : text;
            return draft.length <= 500 ? draft : current;
          })} />}
        <form className="mc-assistant-composer grid grid-cols-[52px_minmax(0,1fr)_52px] items-end gap-2" onSubmit={event => { event.preventDefault(); submit(query); }}>
          <button type="button" aria-label="Open Compass actions" aria-controls="mc-chat-tools-drawer" aria-expanded={optionsOpen}
            onClick={()=>setOptionsOpen(open=>!open)} className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border border-border bg-background text-foreground">
            <Plus size={24} aria-hidden="true"/>
          </button>
          <label className="min-w-0 flex-1"><span className="sr-only">Ask Market Compass</span>
            <textarea value={query} rows={cashflowReview&&query===CASHFLOW_REVIEW_QUESTION?3:1} maxLength={500} enterKeyHint="send" placeholder={financeEdition ? "Ask Compass about finances…" : "Message Compass…"} onChange={e=>setQuery(e.target.value)} onKeyDown={handleComposerKeyDown}
              aria-describedby="mc-composer-hint" className="mc-composer-input max-h-28 min-h-[52px] w-full resize-none rounded-[15px] border border-input bg-background px-3 py-2.5 text-[16px] leading-[1.45] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"/>
          </label>
          {query.trim()&&!listening?
            <button type="submit" disabled={busy} aria-label="Send question"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-[#7fe3b0] text-[#08201a] disabled:opacity-40">
              <Send size={19}/>
            </button>:
            <button type="button" onClick={toggleMic} disabled={!recognitionSupported||busy}
              aria-pressed={listening} aria-label={listening?'Stop listening':'Speak a question'}
              className={'grid h-12 w-12 shrink-0 place-items-center rounded-[14px] text-white disabled:opacity-30 '+(listening?'animate-pulse bg-[hsl(5,60%,47%)]':'bg-[#0b1620]')}>
              {listening?<MicOff size={22}/>:<Mic size={23}/>}
            </button>}
        </form>
        <p id="mc-composer-hint" className="mc-composer-hint mt-2 text-[10px] leading-4 text-muted-foreground">Enter to send · Shift+Enter for a new line</p>
        {!financeEdition && recognitionSupported && (
          <p className={'mc-composer-help mt-1 text-[10px] leading-4 text-muted-foreground '+(listening?'is-listening':'')}>
            <span className="hidden md:inline">Hold Alt + Shift + Space while Compass is focused. Release to review. </span>
            Dictation uses on-device recognition when supported by your browser.
            {listening && <button type="button" className="ml-1 underline" onClick={cancelMic}>Cancel recording</button>}
          </p>
        )}
        {!recognitionSupported && <p className="mc-composer-help mt-1 text-[10px] leading-4 text-muted-foreground">Use your device keyboard microphone to dictate.</p>}
        {status && <p role="status" title={status} className="mc-composer-status mt-2 rounded-xl bg-muted/50 px-3 py-2 text-[11px] leading-5 text-muted-foreground">{status}</p>}
      </div>
    </section>




  </div>;
}
