import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import DisplayApp from './DisplayApp';
import Snowfall from './Snowfall';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { cropPdfCanvasToContent } from './pdfCrop';
import { PDF_RENDER_SCALE } from './pdfRenderConfig';

GlobalWorkerOptions.workerSrc = workerUrl;

type PdfDocument = { id: string; name: string; data: ArrayBuffer; pageCount: number; pdf: PDFDocumentProxy; published: boolean; size?: number; order?: number };
type PageRef = { documentIndex: number; pageNumber: number };
type Settings = {
  associationName: string; crawlerText: string; crawlerSpeed: number; crawlerTextSize: number;
  crawlerTextColor: string; crawlerBgColor: string; isCrawlerStatic: boolean;
  pageChangeDelay: number; zoomLevel: number; christmasMood: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  associationName: 'Asociația de proprietari Bl. PM55, Sc. C',
  crawlerText: 'Bine ați venit la avizierul digital al asociației de proprietari!',
  crawlerSpeed: 35, crawlerTextSize: 16, crawlerTextColor: '#ffffff', crawlerBgColor: '#2563eb',
  isCrawlerStatic: false, pageChangeDelay: 15, zoomLevel: 1, christmasMood: false,
};
const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');
const API = `${BASE_PATH}/api`;
const MAGICFM_API = `${API}/magicfm`;
type MagicFmStatus = 'checking' | 'playing' | 'stopped' | 'error';
type HealthState = { status: 'online' | 'degraded' | 'offline'; timestamp: number; checks: Record<string,{status:string;detail:string;count?:number;secondsAgo?:number|null}> };
const HEALTH_LABELS: Record<string,string> = { nginx:'Nginx / proxy', api:'API principal', documents:'Documente PDF / stocare', settings:'Setări', playback:'Redare / pauză', authentication:'Autentificare Admin', magicfmApi:'API control MagicFM', magicfmPlayer:'Radio MagicFM', display:'Ecran TV / Display' };
function KioskMark({ className = "brand-mark" }: { className?: string }) {
  return <div className={className} aria-hidden="true"><svg viewBox="0 0 48 48" focusable="false">
    <rect x="7" y="6" width="34" height="29" rx="6" fill="none" stroke="currentColor" strokeWidth="2.4"/>
    <path d="M13 14h22M13 20h9M13 26h15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    <path d="M18 36v4m12-4v4M14 41h20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/>
    <circle cx="35" cy="27" r="4.2" fill="#34d399" stroke="#fff" strokeWidth="1.5"/>
  </svg></div>;
}

function PasswordEye({ visible }: { visible: boolean }) { return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{visible ? <><path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></> : <><path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="3"/></>}</svg>; }

async function readLegacyPdfs(): Promise<Array<{ id: string; name: string; data: ArrayBuffer }>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('pm55-infokiosk', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('pdfs')) request.result.createObjectStore('pdfs', { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const records = await new Promise<Array<{ id: string; name: string; data: ArrayBuffer }>>((resolve, reject) => {
    const request = db.transaction('pdfs', 'readonly').objectStore('pdfs').getAll();
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  db.close(); return records;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AdminApp({ onLogout }: { onLogout: () => void }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [documents, setDocuments] = useState<PdfDocument[]>([]);
  const [pages, setPages] = useState<PageRef[]>([]);
  const [currentPage, setCurrentPage] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [magicFmStatus, setMagicFmStatus] = useState<MagicFmStatus>('checking');
  const [magicFmBusy, setMagicFmBusy] = useState(false);
  const [magicFmError, setMagicFmError] = useState('');
  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthCheckedAt, setHealthCheckedAt] = useState(0);
  const [activeTab, setActiveTab] = useState<'documents' | 'announcement' | 'display' | 'admin'>('documents');
  const [renderedPage, setRenderedPage] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const cacheRef = useRef<Map<string, string>>(new Map());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const settingsLoadedRef = useRef(false);
  const settingsEditAtRef = useRef(0);
  const pendingSettingsPatchRef = useRef<Partial<Settings>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [draggedDocumentId, setDraggedDocumentId] = useState<string | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  const submitPasswordChange = async (event: FormEvent) => {
    event.preventDefault(); setPasswordError('');
    if (newPassword !== confirmNewPassword) { setPasswordError('Parola nouă și confirmarea nu coincid.'); return; }
    if (newPassword.length < 12) { setPasswordError('Parola nouă trebuie să aibă minimum 12 caractere.'); return; }
    setPasswordBusy(true);
    try { const response = await fetch(`${API}/auth/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword, newPassword }) }); const result = await response.json() as { error?: string }; if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`); setCurrentPassword(''); setNewPassword(''); setConfirmNewPassword(''); onLogout(); }
    catch (e) { setPasswordError(e instanceof Error ? e.message : 'Nu am putut schimba parola.'); } finally { setPasswordBusy(false); }
  };

  const updateSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    settingsEditAtRef.current = Date.now();
    pendingSettingsPatchRef.current = { ...pendingSettingsPatchRef.current, [key]: value };
    setSettings((current) => ({ ...current, [key]: value }));
  };

  const resetAnnouncementSettings = () => {
    updateSetting('crawlerTextSize', 25);
    updateSetting('crawlerSpeed', 25);
    updateSetting('crawlerBgColor', '#2563eb');
    updateSetting('crawlerTextColor', '#ffffff');
  };

  useEffect(() => {
    let cancelled = false;
    (async () => { try { const response = await fetch(`${API}/settings`, { cache: 'no-store' }); if (!response.ok) throw new Error(`HTTP ${response.status}`); const shared = await response.json() as Settings; if (!cancelled) { setSettings({ ...DEFAULT_SETTINGS, ...shared }); settingsLoadedRef.current = true; } } catch { if (!cancelled) { settingsLoadedRef.current = true; setError('Nu pot încărca setările centrale de pe server.'); } } })();
    return () => { cancelled = true; };
  }, []);
  // Poll shared settings less aggressively. Never replace a field while an Admin is editing it.
  useEffect(() => {
    let cancelled = false;
    const refreshSettings = async () => {
      const active = document.activeElement;
      const editingInAdmin = active instanceof HTMLElement && active.matches('input, textarea, select') && Boolean(active.closest('.side-panel'));
      if (!settingsLoadedRef.current || editingInAdmin || Date.now() - settingsEditAtRef.current < 5000) return;
      try {
        const response = await fetch(`${API}/settings`, { cache: 'no-store' });
        if (!response.ok) return;
        const shared = { ...DEFAULT_SETTINGS, ...await response.json() as Settings };
        if (!cancelled) setSettings(current => JSON.stringify(current) === JSON.stringify(shared) ? current : shared);
      } catch { /* păstrăm ultima configurație cunoscută */ }
    };
    const timer = window.setInterval(() => void refreshSettings(), 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);
  // Shared playback state: one server backend controls every Admin and Display.
  const setSharedPlayback = useCallback(async (next: boolean) => {
    setIsPlaying(next);
    try {
      const response = await fetch(`${API}/playback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isPlaying: next }) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch { setError('Starea Redare/Pauză nu a putut fi sincronizată cu server.'); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => { try { const response = await fetch(`${API}/playback`, { cache: 'no-store' }); if (!response.ok) throw new Error('playback unavailable'); const state = await response.json() as { isPlaying: boolean; currentPageIndex?: number }; if (!cancelled) { setIsPlaying(state.isPlaying); if (typeof state.currentPageIndex === 'number') setCurrentPage(state.currentPageIndex); } } catch { /* păstrăm ultima stare cunoscută */ } };
    void refresh(); const timer = window.setInterval(() => void refresh(), 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!settingsLoadedRef.current || Object.keys(pendingSettingsPatchRef.current).length === 0) return;
    const timer = window.setTimeout(async () => {
      const patch = pendingSettingsPatchRef.current;
      pendingSettingsPatchRef.current = {};
      try {
        const response = await fetch(`${API}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch {
        pendingSettingsPatchRef.current = { ...patch, ...pendingSettingsPatchRef.current };
        setError('Setările nu au putut fi salvate pe server.');
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [settings]);

  const refreshMagicFmStatus = useCallback(async () => {
    try {
      const response = await fetch(`${MAGICFM_API}/status`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json() as { playing: boolean };
      setMagicFmStatus(result.playing ? 'playing' : 'stopped');
      setMagicFmError('');
    } catch {
      setMagicFmStatus('error');
      setMagicFmError('Serviciul audio nu este disponibil. Rulează scripts/install-magicfm.sh pe server.');
    }
  }, []);

  useEffect(() => {
    void refreshMagicFmStatus();
    const timer = window.setInterval(() => void refreshMagicFmStatus(), 3000);
    return () => window.clearInterval(timer);
  }, [refreshMagicFmStatus]);
  useEffect(() => {
    let cancelled = false;
    const refreshHealth = async () => {
      try {
        const response = await fetch(`${API}/health/details`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const result = await response.json() as HealthState;
        if (!cancelled) { setHealth(result); setHealthCheckedAt(Date.now()); }
      } catch {
        if (!cancelled) { setHealth({ status: 'offline', timestamp: Date.now()/1000, checks: { api: { status: 'offline', detail: 'API-ul nu răspunde prin Nginx.' }, nginx: { status: 'offline', detail: 'Nu se poate confirma accesul prin Nginx.' } } }); setHealthCheckedAt(Date.now()); }
      }
    };
    void refreshHealth(); const timer = window.setInterval(() => void refreshHealth(), 10000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  const toggleMagicFm = async () => {
    setMagicFmBusy(true); setMagicFmError('');
    try {
      const action = magicFmStatus === 'playing' ? 'stop' : 'start';
      const response = await fetch(`${MAGICFM_API}/${action}`, { method: 'POST' });
      const result = await response.json() as { playing?: boolean; error?: string };
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      setMagicFmStatus(result.playing ? 'playing' : 'stopped');
    } catch (radioError) {
      setMagicFmStatus('error');
      setMagicFmError(radioError instanceof Error ? radioError.message : 'Nu am putut controla Magic FM.');
    } finally { setMagicFmBusy(false); }
  };



  const refreshDocuments = useCallback(async () => {
    const response = await fetch(`${API}/documents`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const metadata = await response.json() as Array<{ id: string; name: string; published: boolean; size: number; order: number }>;
    const signature = metadata.map(x => `${x.id}:${x.published}:${x.size}:${x.order}`).join('|');
    const currentSignature = documents.map(x => `${x.id}:${x.published}:${x.size}:${x.order}`).join('|');
    if (signature === currentSignature) return;
    const loaded: PdfDocument[] = [];
    for (const item of metadata) {
      const fileResponse = await fetch(`${API}/documents/${item.id}/file`, { cache: 'no-store' });
      if (!fileResponse.ok) continue;
      const data = await fileResponse.arrayBuffer();
      let pdf: PDFDocumentProxy;
      try { pdf = await getDocument({ data: new Uint8Array(data.slice(0)) }).promise; }
      catch (pdfError) { const detail = pdfError instanceof Error ? pdfError.message : String(pdfError); throw new Error(`Fișierul „${item.name}” a fost descărcat, dar PDF.js nu l-a putut procesa. Verifică încărcarea PDF.js Worker (.mjs). Detalii: ${detail}`); }
      loaded.push({ ...item, data, pdf, pageCount: pdf.numPages });
    }
    documents.forEach(doc => { if (!loaded.some(item => item.id === doc.id)) void doc.pdf.destroy(); });
    setDocuments(loaded);
    setPages(loaded.flatMap(doc => Array.from({ length: doc.pageCount }, (_, index) => ({ documentIndex: -1, pageNumber: index + 1, documentId: doc.id } as PageRef & { documentId: string }))));
    cacheRef.current.clear(); setCurrentPage(0); setSelectedIds([]);
  }, [documents]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => { try { await refreshDocuments(); if (!cancelled) setError(''); } catch (loadError) { if (!cancelled) { const detail = loadError instanceof Error ? loadError.message : String(loadError); setError(/worker|dynamically imported module|fake worker|mime/i.test(detail) ? `Documentele sunt accesibile, dar PDF.js nu poate încărca modulul Worker. Verifică tipul MIME pentru fișierele .mjs în Nginx. Detalii: ${detail}` : `Nu pot accesa documentele centrale de pe server. Detalii: ${detail}`); } } };
    void load(); const timer = window.setInterval(() => void load(), 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [refreshDocuments]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const migrated = new Set<string>(JSON.parse(localStorage.getItem('pm55-v103-migrated-legacy-ids') || '[]'));
        const legacy = await readLegacyPdfs();
        let count = 0;
        for (const record of legacy) {
          if (cancelled || migrated.has(record.id)) continue;
          const form = new FormData(); form.append('files', new Blob([record.data], { type: 'application/pdf' }), record.name);
          const response = await fetch(`${API}/documents`, { method: 'POST', body: form });
          if (!response.ok) throw new Error(`Migrarea ${record.name} a eșuat (HTTP ${response.status}).`);
          migrated.add(record.id); localStorage.setItem('pm55-v103-migrated-legacy-ids', JSON.stringify([...migrated])); count++;
        }
        if (!cancelled && count) { await refreshDocuments(); setNotice(`${count} document(e) locale din versiunea 1.0.2 au fost copiate pe server. Originalele au fost păstrate în browser.`); }
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : 'Migrarea documentelor locale a eșuat.'); }
    })();
    return () => { cancelled = true; };
  }, [refreshDocuments]);

  // Admin preview follows the same publication rule as the TV Display.
  // Unpublished documents remain in the management list, but their pages
  // are excluded from the live preview sequence.
  const normalizedPages = useMemo(() => pages.map((page) => {
    const docIndex = documents.findIndex((doc) =>
      doc.id === (page as PageRef & { documentId?: string }).documentId && doc.published
    );
    return { documentIndex: docIndex, pageNumber: page.pageNumber };
  }).filter((page) => page.documentIndex >= 0), [pages, documents]);

  useEffect(() => {
    if (!normalizedPages.length) { setCurrentPage(0); setRenderedPage(''); return; }
    setCurrentPage((index) => Math.min(index, normalizedPages.length - 1));
  }, [normalizedPages.length]);

  const activePage = normalizedPages[currentPage];
  const activeDocument = activePage ? documents[activePage.documentIndex] : undefined;

  const renderPage = useCallback(async () => {
    if (!activeDocument || !activePage || !canvasRef.current) return;
    const cacheKey = `${activeDocument.id}:${activePage.pageNumber}:${PDF_RENDER_SCALE}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) { setRenderedPage(cached); return; }
    renderTaskRef.current?.cancel();
    try {
      const page = await activeDocument.pdf.getPage(activePage.pageNumber);
      const scale = PDF_RENDER_SCALE;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) return;
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
      const task = page.render({ canvasContext: context, viewport, background: '#ffffff' });
      renderTaskRef.current = task;
      await task.promise;
      const croppedCanvas = cropPdfCanvasToContent(canvas);
      const image = croppedCanvas.toDataURL('image/jpeg', 0.94);
      cacheRef.current.set(cacheKey, image);
      if (cacheRef.current.size > 4) cacheRef.current.delete(cacheRef.current.keys().next().value!);
      setRenderedPage(image);
    } catch (renderError) {
      if (!(renderError instanceof Error && renderError.name === 'RenderingCancelledException'))
        setError(`Nu s-a putut reda pagina PDF: ${renderError instanceof Error ? renderError.message : 'eroare necunoscută'}`);
    }
  }, [activeDocument, activePage]);

  useEffect(() => { void renderPage(); return () => renderTaskRef.current?.cancel(); }, [renderPage]);


  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(event.target.files || []); if (!files.length) return;
    setError(''); setNotice(''); setIsLoading(true);
    const form = new FormData(); let invalid = files.filter(file => file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf'));
    files.filter(file => !invalid.includes(file)).forEach(file => form.append('files', file, file.name));
    try {
      if (invalid.length) throw new Error(`Fișiere ignorate (nu sunt PDF): ${invalid.map(f => f.name).join(', ')}`);
      const response = await fetch(`${API}/documents`, { method: 'POST', body: form });
      const result = await response.json() as Array<{ name: string }> | { error?: string };
      if (!response.ok) throw new Error(('error' in result && result.error) || `HTTP ${response.status}`);
      await refreshDocuments(); setNotice(`${files.length} document(e) încărcat(e) pe server. Documentele sunt NEPUBLICATE până la activarea publicării.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Încărcarea a eșuat.'); }
    finally { setIsLoading(false); if (fileInputRef.current) fileInputRef.current.value = ''; }
  };

  const removeDocument = async (id: string) => {
    const doc = documents.find(item => item.id === id); if (!doc) return;
    const confirmed = window.confirm(`Ești sigur că vrei să ștergi acest document?\n\n${doc.name}\n\nDocumentul nu va mai putea fi recuperat.`);
    if (!confirmed) return;
    try { const response = await fetch(`${API}/documents/${id}`, { method: 'DELETE' }); if (!response.ok) { const result = await response.json(); throw new Error(result.error || `HTTP ${response.status}`); } await refreshDocuments(); setNotice(`${doc.name} a fost șters de pe server.`); }
    catch (e) { setError(e instanceof Error ? e.message : 'Ștergerea a eșuat.'); }
  };
  const reorderDocuments = async (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId || isSavingOrder) return;
    const reordered = [...documents];
    const from = reordered.findIndex(doc => doc.id === sourceId);
    const to = reordered.findIndex(doc => doc.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    setDocuments(reordered);
    setIsSavingOrder(true);
    setError('');
    try {
      // Persist a contiguous order on the server host. Both Admin and Display
      // read this same ordered list from GET /documents.
      for (let index = 0; index < reordered.length; index++) {
        const response = await fetch(`${API}/documents/${reordered[index].id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order: index }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      }
      await refreshDocuments();
      setNotice('Ordinea documentelor a fost salvată și va fi folosită și pe ecranul TV.');
    } catch (e) {
      setError(`Nu am putut salva ordinea documentelor: ${e instanceof Error ? e.message : 'eroare necunoscută'}`);
      await refreshDocuments();
    } finally {
      setIsSavingOrder(false);
      setDraggedDocumentId(null);
    }
  };

  const setPublished = async (id: string, published: boolean) => {
    try { const response = await fetch(`${API}/documents/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ published }) }); if (!response.ok) throw new Error(`HTTP ${response.status}`); await refreshDocuments(); setNotice(published ? 'Document publicat pe ecranul TV.' : 'Document retras de pe ecranul TV.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Nu am putut modifica publicarea.'); }
  };
  const deleteSelected = async () => {
    if (!selectedIds.length) return;
    const count = selectedIds.length;
    const confirmationMessage = count === 1
      ? 'Ești sigur că vrei să ștergi acest document?\n\nDocumentul nu va mai putea fi recuperat.'
      : `Ești sigur că vrei să ștergi aceste ${count} documente?\n\nDocumentele nu vor mai putea fi recuperate.`;
    if (!window.confirm(confirmationMessage)) return;
    for (const id of selectedIds) { const response = await fetch(`${API}/documents/${id}`, { method: 'DELETE' }); if (!response.ok) { setError(`Eroare la ștergerea documentului ${id}.`); return; } }
    await refreshDocuments(); setNotice('Documentele selectate au fost șterse.');
  };

  const totalPages = normalizedPages.length;
  const goToPage = (index: number) => { if (!totalPages) return; const next = (index + totalPages) % totalPages; setCurrentPage(next); setIsPlaying(false); void fetch(`${API}/playback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPageIndex: next, isPlaying: false }) }); };


  const totalBytes = documents.reduce((sum, doc) => sum + (doc.size ?? doc.data.byteLength), 0);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand"><KioskMark /><div><strong>PM55 <span>Digital Signage</span></strong><small>AVIZIER DIGITAL · SCARA C</small></div></div>
        <div className="topbar-actions"><button className={`button magicfm-button ${magicFmStatus === 'playing' ? 'magicfm-playing' : 'magicfm-stopped'}`} onClick={() => void toggleMagicFm()} disabled={magicFmBusy || magicFmStatus === 'checking'} title={magicFmError || (magicFmStatus === 'playing' ? 'Oprește Magic FM' : 'Pornește Magic FM')}><span>{magicFmStatus === 'playing' ? 'Ⅱ' : '▶'}</span> MagicFM</button><button className="button button-outline topbar-action-button" onClick={onLogout}><span aria-hidden="true">↪</span> Ieșire</button></div>
      </header>

      <main className="main-layout">
        <section className="intro"><div><div className="eyebrow">CENTRU DE CONTROL</div><h1>{settings.associationName}</h1><p>Gestionează documentele și mesajele afișate pe ecranul asociației.</p></div></section>

        <section className="stats-grid">
          <article className="stat-card"><span className="stat-icon blue">▤</span><div><small>DOCUMENTE PDF</small><strong>{documents.length}</strong><span>fișiere încărcate</span></div></article>
          <article className="stat-card"><span className="stat-icon violet">▧</span><div><small>TOTAL PAGINI</small><strong>{totalPages}</strong><span>în lista de prezentare</span></div></article>
          <article className="stat-card"><span className="stat-icon green">◉</span><div><small>SPAȚIU UTILIZAT</small><strong>{formatBytes(totalBytes)}</strong><span>stocare centrală pe server</span></div></article>
          <article className="stat-card"><span className="stat-icon amber">▶</span><div><small>PREZENTARE</small><strong>{isPlaying ? 'Activă' : 'Pauză'}</strong><span>{totalPages ? `Pagina ${currentPage + 1} din ${totalPages}` : 'Niciun document'}</span></div></article>
          <article className="stat-card monitor-stat-card" aria-label="Monitorizare sistem și ecran TV">
            <span className="stat-icon monitor-stat-icon">◎</span>
            <div className="monitor-stat-content">
              <small>MONITORIZARE</small>
              <div className="monitor-state-line"><i className={`monitor-dot monitor-${health?.status ?? 'checking'}`} /><strong>{health?.status === 'online' ? 'Sistem Online' : health?.status === 'degraded' ? 'Sistem Degradat' : health?.status === 'offline' ? 'Sistem Offline' : 'Se verifică sistemul'}</strong></div>
              <div className="monitor-state-line"><i className={`monitor-dot monitor-${health?.checks?.display?.status ?? 'checking'}`} /><strong>{health?.checks?.display?.status === 'online' ? 'Ecran TV Online' : health?.checks?.display?.status === 'offline' ? 'Ecran TV Offline' : 'Ecran TV: verificare'}</strong></div>
            </div>
          </article>
        </section>

        <section className="workspace">
          <div className="workspace-main">
            <div className="section-heading"><div><div className="eyebrow">ECRAN DE PREZENTARE</div><h2>Previzualizare live</h2></div><div className="preview-actions"><button className={`button ${settings.christmasMood ? 'button-christmas-active' : 'button-primary'}`} aria-pressed={settings.christmasMood} onClick={() => updateSetting('christmasMood', !settings.christmasMood)}>❄ {settings.christmasMood ? 'Christmas Mood ON' : 'Christmas Mood'}</button><button className="button button-primary" onClick={() => window.open(`${BASE_PATH}/display`, '_blank', 'noopener,noreferrer')}>⛶ Deschide ecranul TV</button></div></div>
            <div className="display-frame">
              <div className="display-topline"><span>PM55 · SCARA C</span><span>{activeDocument ? activeDocument.name : 'Așteaptă documente'}</span></div>
              <div className="display-canvas">
                {renderedPage ? <img src={renderedPage} style={{ transform: `scale(${settings.zoomLevel})` }} alt={`Pagina ${activePage?.pageNumber ?? ''} din ${activeDocument?.name ?? ''}`} /> : <div className="empty-display"><div className="empty-icon">▤</div><strong>Niciun document în prezentare</strong><span>Încarcă unul sau mai multe fișiere PDF pentru a începe.</span><button className="button button-primary" onClick={() => { setActiveTab('documents'); fileInputRef.current?.click(); }}>Încarcă PDF-uri</button></div>}
                {settings.christmasMood && <Snowfall />}
              </div>
              <div className="display-footer" style={{ backgroundColor: settings.crawlerBgColor, color: settings.crawlerTextColor, fontSize: `${Math.min(settings.crawlerTextSize, 25)}px`, height: `${Math.min(settings.crawlerTextSize, 25) + 10}px`, minHeight: `${Math.min(settings.crawlerTextSize, 25) + 10}px`, maxHeight: `${Math.min(settings.crawlerTextSize, 25) + 10}px` }}>
                <div className={settings.isCrawlerStatic ? 'ticker ticker-static' : 'ticker'} style={settings.isCrawlerStatic ? undefined : { animationDuration: `${settings.crawlerSpeed}s` }}>{settings.crawlerText || ' '}</div>
              </div>
            </div>
            <div className="player-controls"><div className="player-left"><button className="icon-button" aria-label="Pagina anterioară" disabled={!totalPages} onClick={() => goToPage(currentPage - 1)}>‹</button><button className="button button-primary play-button" disabled={!totalPages} onClick={() => void setSharedPlayback(!isPlaying)}>{isPlaying ? 'Ⅱ Pauză' : '▶ Redare'}</button><button className="icon-button" aria-label="Pagina următoare" disabled={!totalPages} onClick={() => goToPage(currentPage + 1)}>›</button><span className="page-indicator">{totalPages ? `${currentPage + 1} / ${totalPages}` : '0 / 0'}</span></div></div>
          </div>

          <aside className="side-panel">
            <div className="tab-list"><button className={activeTab === 'documents' ? 'tab active' : 'tab'} onClick={() => setActiveTab('documents')}>Documente</button><button className={activeTab === 'announcement' ? 'tab active' : 'tab'} onClick={() => setActiveTab('announcement')}>Mesaj</button><button className={activeTab === 'display' ? 'tab active' : 'tab'} onClick={() => setActiveTab('display')}>Afișare</button><button className={activeTab === 'admin' ? 'tab active' : 'tab'} onClick={() => setActiveTab('admin')}>Admin</button></div>
            {activeTab === 'documents' && <div className="panel-content"><div className="panel-title-row"><div><h3>Setări Documente PDF</h3><p>Trage documentele pentru a schimba ordinea. Ecranul TV respectă aceeași ordine.</p></div><span className="count-badge">{documents.length}</span></div><button className="upload-zone" onClick={() => fileInputRef.current?.click()}><span className="upload-symbol">＋</span><strong>{isLoading ? 'Se procesează...' : 'Adaugă documente PDF'}</strong><small>Poți selecta mai multe fișiere simultan</small></button><input ref={fileInputRef} className="visually-hidden" type="file" accept="application/pdf,.pdf" multiple onChange={handleUpload} /><div className="document-list">{documents.length > 0 && <div className="bulk-actions"><label><input type="checkbox" checked={selectedIds.length === documents.length} onChange={e => setSelectedIds(e.target.checked ? documents.map(d => d.id) : [])}/> Selectează toate</label><button className="button button-outline" disabled={!selectedIds.length} onClick={() => void deleteSelected()}>Șterge selecția ({selectedIds.length})</button></div>}{documents.map((doc) => <div className={`document-item${draggedDocumentId === doc.id ? ' is-dragging' : ''}`} key={doc.id} draggable={!isSavingOrder} onDragStart={event => { setDraggedDocumentId(doc.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', doc.id); }} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }} onDrop={event => { event.preventDefault(); const sourceId = event.dataTransfer.getData('text/plain') || draggedDocumentId; if (sourceId) void reorderDocuments(sourceId, doc.id); }} onDragEnd={() => setDraggedDocumentId(null)}><span className="drag-handle" title="Trage pentru a schimba ordinea" aria-label="Trage pentru a schimba ordinea">⠿</span><input type="checkbox" aria-label={`Selectează ${doc.name}`} checked={selectedIds.includes(doc.id)} onChange={e => setSelectedIds(current => e.target.checked ? [...current, doc.id] : current.filter(id => id !== doc.id))}/><div className="pdf-icon">PDF</div><div className="document-info"><strong title={doc.name}>{doc.name}</strong><small>{doc.pageCount} pagini · {formatBytes(doc.size ?? doc.data.byteLength)}</small><small className={doc.published ? "publish-state published" : "publish-state"}>{doc.published ? "PUBLICAT" : "NEPUBLICAT"}</small></div><button className="button button-outline publish-button" onClick={() => void setPublished(doc.id, !doc.published)}>{doc.published ? "Retrage" : "Publică"}</button><button className="remove-button" title={`Elimină ${doc.name}`} onClick={() => void removeDocument(doc.id)}>×</button></div>)}{!documents.length && <div className="list-empty">Nu ai încărcat niciun document.</div>}</div><div className="panel-note"><span>ⓘ</span><p>Documentele și setările sunt centralizate pe server și comune tuturor stațiilor Admin. Numai documentele publicate apar pe ecran.</p></div></div>}
            {activeTab === 'announcement' && <div className="panel-content"><div className="panel-title-row"><div><h3>Setări Mesaj de Informare</h3><p>Personalizează banda de anunțuri.</p></div><button className="button button-outline settings-reset-button" type="button" onClick={resetAnnouncementSettings}>Resetează setările</button></div><label className="field-label">Text afișat</label><textarea className="text-input" rows={4} value={settings.crawlerText} onChange={(e) => updateSetting('crawlerText', e.target.value)} placeholder="Scrie mesajul pentru locatari..." /><div className="field-row"><label className="field-label">Viteză derulare <strong>{settings.crawlerSpeed}s</strong></label><input type="range" min="1" max="100" value={settings.crawlerSpeed} onChange={(e) => updateSetting('crawlerSpeed', Number(e.target.value))} /></div><div className="field-row"><label className="field-label">Dimensiune text <strong>{settings.crawlerTextSize}px</strong></label><input type="range" min="10" max="25" value={settings.crawlerTextSize} onChange={(e) => updateSetting('crawlerTextSize', Number(e.target.value))} /></div><div className="color-grid"><label className="color-field"><span>Culoare text</span><input type="color" value={settings.crawlerTextColor} onChange={(e) => updateSetting('crawlerTextColor', e.target.value)} /></label><label className="color-field"><span>Fundal banner</span><input type="color" value={settings.crawlerBgColor} onChange={(e) => updateSetting('crawlerBgColor', e.target.value)} /></label></div><label className="switch-row"><span><strong>Mesaj static</strong><small>Centrează textul fără derulare</small></span><input type="checkbox" checked={settings.isCrawlerStatic} onChange={(e) => updateSetting('isCrawlerStatic', e.target.checked)} /><i /></label></div>}
            {activeTab === 'display' && <div className="panel-content"><div className="panel-title-row"><div><h3>Setări Afișare</h3><p>Configurează comportamentul prezentării.</p></div></div><div className="field-row"><label className="field-label">Numele asociației</label><input className="text-input single-line" value={settings.associationName} onChange={(e) => updateSetting('associationName', e.target.value)} /></div><div className="field-row"><label className="field-label">Schimbare pagină <strong>{settings.pageChangeDelay}s</strong></label><input type="range" min="0.5" max="45" step="0.5" value={settings.pageChangeDelay} onChange={(e) => updateSetting('pageChangeDelay', Number(e.target.value))} /></div><div className="field-row"><label className="field-label">Nivel zoom <strong>{Math.round(settings.zoomLevel * 100)}%</strong></label><input type="range" min="0.5" max="2" step="0.02" value={settings.zoomLevel} onChange={(e) => updateSetting('zoomLevel', Number(e.target.value))} /><button className="button button-outline full-button" onClick={() => updateSetting('zoomLevel', 1)}>Fit to screen</button></div><button className="button button-outline full-button" onClick={() => { settingsEditAtRef.current = Date.now(); setSettings(DEFAULT_SETTINGS); setNotice('Setările au fost resetate.'); }}>Resetează setările</button></div>}
            {activeTab === 'admin' && <div className="panel-content admin-settings"><div className="panel-title-row"><div><h3>Monitorizare sistem</h3><p>Starea serviciilor și a componentelor InfoKiosk. Actualizare automată la 10 secunde.</p></div><span className={`health-overall health-${health?.status ?? 'checking'}`}>{health?.status === 'online' ? 'ONLINE' : health?.status === 'degraded' ? 'DEGRADAT' : health?.status === 'offline' ? 'OFFLINE' : 'VERIFICARE'}</span></div><div className="health-grid">{Object.entries(health?.checks ?? {}).map(([key,item]) => <div className="health-item" key={key}><span className={`health-dot health-dot-${item.status}`} /><div><strong>{HEALTH_LABELS[key] ?? key}</strong><small>{item.detail}{key === 'documents' && typeof item.count === 'number' ? ` (${item.count} documente)` : ''}{key === 'display' && typeof item.secondsAgo === 'number' ? ` · ${item.secondsAgo}s în urmă` : ''}</small></div><b className={`health-state health-text-${item.status}`}>{item.status === 'online' ? 'Online' : item.status === 'stopped' ? 'Oprit' : item.status === 'degraded' ? 'Degradat' : 'Offline'}</b></div>)}</div><p className="health-updated">Ultima verificare: {healthCheckedAt ? new Date(healthCheckedAt).toLocaleTimeString('ro-RO') : '—'}</p><div className="admin-section-divider"/><div className="panel-title-row"><div><h3>Setări Administrative</h3><p>Gestionează securitatea contului de administrare.</p></div></div><form className="admin-password-form" onSubmit={submitPasswordChange}><div className="admin-password-section"><div className="admin-security-icon" aria-hidden="true">⌑</div><div><strong>Schimbare parolă</strong><small>Folosește o parolă nouă de minimum 12 caractere.</small></div></div>
              <label className="field-label admin-field-label">Parola actuală</label><div className="password-input-wrap"><input className="text-input single-line" type={showCurrentPassword ? 'text' : 'password'} autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} required /><button type="button" className="password-visibility-toggle" onClick={() => setShowCurrentPassword(v => !v)} aria-label={showCurrentPassword ? 'Ascunde parola actuală' : 'Arată parola actuală'}><PasswordEye visible={showCurrentPassword} /></button></div>
              <label className="field-label admin-field-label">Parola nouă</label><div className="password-input-wrap"><input className="text-input single-line" type={showNewPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} value={newPassword} onChange={e => setNewPassword(e.target.value)} required /><button type="button" className="password-visibility-toggle" onClick={() => setShowNewPassword(v => !v)} aria-label={showNewPassword ? 'Ascunde parola nouă' : 'Arată parola nouă'}><PasswordEye visible={showNewPassword} /></button></div>
              <label className="field-label admin-field-label">Confirmă parola nouă</label><div className="password-input-wrap"><input className="text-input single-line" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} value={confirmNewPassword} onChange={e => setConfirmNewPassword(e.target.value)} required /><button type="button" className="password-visibility-toggle" onClick={() => setShowConfirmPassword(v => !v)} aria-label={showConfirmPassword ? 'Ascunde confirmarea parolei' : 'Arată confirmarea parolei'}><PasswordEye visible={showConfirmPassword} /></button></div>
              {passwordError && <div className="auth-error">{passwordError}</div>}<button className="button button-primary full-button admin-password-submit" disabled={passwordBusy}>{passwordBusy ? 'Se salvează…' : 'Schimbă parola'}</button><p className="admin-password-note">După schimbarea parolei, sesiunea curentă se va închide și va trebui să te autentifici din nou.</p></form></div>}
          </aside>
        </section>
        {magicFmError && <div className="message message-error"><span>!</span><p>{magicFmError}</p><button onClick={() => setMagicFmError('')}>×</button></div>}
        {(error || notice) && <div className={error ? 'message message-error' : 'message message-success'}><span>{error ? '!' : '✓'}</span><p>{error || notice}</p><button onClick={() => { setError(''); setNotice(''); }}>×</button></div>}
        <footer className="app-footer"><span>PM55 DIGITAL SIGNAGE <b>·</b> VERSIUNE {__APP_VERSION__}</span><span>© 2026 Asociația de proprietari Bl. PM55, Sc. C</span></footer>
      </main>
      <canvas ref={canvasRef} className="render-canvas" aria-hidden="true" />
    </div>
  );
}


function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [showPassword, setShowPassword] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); setBusy(true); try { const response = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }); const result = await response.json() as { error?: string }; if (!response.ok) throw new Error(result.error || 'Autentificare eșuată.'); onLogin(); } catch (e) { setError(e instanceof Error ? e.message : 'Nu m-am putut autentifica.'); } finally { setBusy(false); } };
  return <main className="auth-screen"><form className="auth-card" onSubmit={submit}><KioskMark className="auth-brand-mark" /><div className="eyebrow">PM55 · AVIZIER DIGITAL</div><h1>Administrare</h1><p>Autentifică-te pentru a accesa panoul de administrare.</p><label>Username<input autoComplete="username" autoFocus value={username} onChange={e => setUsername(e.target.value)} required /></label><label>Parolă<div className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><button type="button" className="password-visibility-toggle" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Ascunde parola' : 'Arată parola'}><PasswordEye visible={showPassword} /></button></div></label>{error && <div className="auth-error">{error}</div>}<button className="button button-primary auth-submit" disabled={busy}>{busy ? 'Se verifică…' : 'Autentificare'}</button><small>Sesiunea expiră automat după 2 ore.</small></form></main>;
}

function AdminGate() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null); const [configured, setConfigured] = useState(true);
  const check = async () => { try { const response = await fetch(`${API}/auth/status`, { cache: 'no-store' }); const state = await response.json() as { authenticated: boolean; configured: boolean }; setConfigured(state.configured); setAuthenticated(state.authenticated); } catch { setAuthenticated(false); } };
  useEffect(() => { void check(); const timer = window.setInterval(() => void check(), 20000); return () => window.clearInterval(timer); }, []);
  const logout = async () => { try { await fetch(`${API}/auth/logout`, { method: 'POST' }); } finally { setAuthenticated(false); } };
  if (authenticated === null) return <main className="auth-screen"><div className="auth-loading">Se verifică sesiunea…</div></main>;
  if (!configured) return <main className="auth-screen"><div className="auth-card"><KioskMark className="auth-brand-mark" /><h1>Configurare necesară</h1><p>Credentialele Admin nu au fost configurate pe server.</p><code>python3 scripts/set-admin-password.py</code><p>Apoi repornește serviciul <code>pm55-magicfm.service</code>.</p></div></main>;
  return authenticated ? <AdminApp onLogout={() => void logout()} /> : <LoginScreen onLogin={() => setAuthenticated(true)} />;
}

export default function App() {
  const isDisplayRoute = window.location.pathname.replace(/\/$/, '') === `${BASE_PATH}/display`;
  return isDisplayRoute ? <DisplayApp /> : <AdminGate />;
}
