import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Circle,
  Clock,
  FileAudio,
  Image as ImageIcon,
  Info,
  Lock,
  Mic2,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  UserPlus,
  X,
} from 'lucide-react';
import { api, errorMessage } from '../api';
import PageArt from '../components/PageArt';
import HookPicker from '../components/HookPicker';
import { CATEGORY_GUIDE, CATEGORIES_RULE, UPLOAD_LIMITS } from '../ruleCopy';
import { useAuth } from '../auth';
import { GENRES, type Song } from '../types';
import { LABEL_OPTIONS, LABEL_QUESTION, LABEL_QUESTION_HINT, suggestedLabel } from '../../shared/labelHelper';

// Shown before an account is made, so every creator sees the full gate and the AI declaration first.
function UploadGateChecklist() {
  return (
    <div className="gate-checklist">
      <strong>Upload gate checklist</strong>
      <ul>
        <li>
          <strong>File type and size:</strong> {UPLOAD_LIMITS}
        </li>
        <li>
          <strong>Preview:</strong> see your cover preview and check your title, genre, and lyrics before you send.
        </li>
        <li>
          <strong>Genre matching:</strong> your song battles its own genre by default. Open Genre only happens when both songs choose it.
        </li>
        <li>
          <strong>AI declaration:</strong> {CATEGORIES_RULE} {CATEGORY_GUIDE}
        </li>
        <li>
          <strong>Rights:</strong> upload only songs, covers, and lyrics you own or have permission to use. No covers, remixes, or samples without a license.
        </li>
        <li>
          <strong>Price after the first:</strong> First regular battle free, then $5.00 per battle. <Link to="/pricing" className="text-link">See all pricing</Link>
        </li>
      </ul>
    </div>
  );
}

type CheckState = 'idle' | 'reading' | 'ok' | 'bad';

function checkIcon(state: CheckState, pending: 'circle' | 'clock' = 'circle') {
  if (state === 'ok') return <Check size={13} aria-label="passed" />;
  if (state === 'bad') return <X size={13} aria-label="failed" />;
  if (state === 'reading') return <Sparkles size={13} className="spin-slow" aria-label="checking" />;
  if (pending === 'clock') return <Clock size={12} aria-label="runs when you tap Send" />;
  return <Circle size={9} aria-label="not checked yet" />;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function Upload() {
  const { user, loading, refresh, setUser } = useAuth();
  const navigate = useNavigate();
  const audioRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState('');
  const [audioDuration, setAudioDuration] = useState(0);
  const [hookStartSec, setHookStartSec] = useState(0);
  const [hookPicked, setHookPicked] = useState(false);
  const [durationCheck, setDurationCheck] = useState<CheckState>('idle');
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'done'>('idle');
  const [normalizationOk, setNormalizationOk] = useState(true);
  const [duplicateCheck, setDuplicateCheck] = useState<CheckState>('idle');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string>('');
  const [title, setTitle] = useState('');
  const [genre, setGenre] = useState('');
  const [category, setCategory] = useState('');
  const [labelAnswer, setLabelAnswer] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [explicit, setExplicit] = useState(false);
  const [declaration, setDeclaration] = useState(false);
  const [openGenre, setOpenGenre] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [switchBusy, setSwitchBusy] = useState(false);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreview('');
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  // The hook player uses the local file before upload, so no server call is needed.
  useEffect(() => {
    if (!audioFile) {
      setAudioPreviewUrl('');
      setAudioDuration(0);
      return;
    }
    const url = URL.createObjectURL(audioFile);
    setAudioPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioFile]);

  // Read the audio length in the browser so the length chip only checks after the file is read.
  useEffect(() => {
    if (!audioFile) {
      setDurationCheck('idle');
      return;
    }
    setDurationCheck('reading');
    const url = URL.createObjectURL(audioFile);
    const probe = new Audio();
    let cancelled = false;
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      if (cancelled) return;
      const sec = probe.duration;
      if (!Number.isFinite(sec) || sec <= 0) {
        setDurationCheck('idle');
        return;
      }
      setAudioDuration(sec);
      if (sec < 20) {
        setDurationCheck('bad');
        setError('Songs must be at least 20 seconds long.');
      } else if (sec > 480) {
        setDurationCheck('bad');
        setError('Songs can be at most 8 minutes long.');
      } else {
        setDurationCheck('ok');
      }
    };
    probe.onerror = () => {
      if (!cancelled) setDurationCheck('idle');
    };
    probe.src = url;
    return () => {
      cancelled = true;
      probe.onloadedmetadata = null;
      probe.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [audioFile]);

  const songLimit = useMemo(() => (user?.isPro ? 50 : 5), [user]);
  const suggested = suggestedLabel(labelAnswer);

  // One tap on a helper answer selects the suggested label. The creator can still change it.
  const chooseLabelAnswer = (id: string, suggestedCategory: string) => {
    setLabelAnswer(id);
    setCategory(suggestedCategory);
  };
  const audioAccept = '.mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4';
  const coverAccept = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

  const pickAudio = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    setError('');
    if (f) {
      const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
      if (!['.mp3', '.wav', '.m4a'].includes(ext)) {
        setError('Audio must be an MP3, WAV, or M4A file.');
        setAudioFile(null);
        return;
      }
      if (f.size > 20 * 1024 * 1024) {
        setError('Audio file is too large. Maximum size is 20 MB.');
        setAudioFile(null);
        return;
      }
    }
    setAudioFile(f);
    setHookStartSec(0);
    setHookPicked(false);
    setUploadStage('idle');
    setNormalizationOk(true);
    setDuplicateCheck('idle');
  };

  const pickCover = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    setError('');
    if (f) {
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(f.name.slice(f.name.lastIndexOf('.')).toLowerCase())) {
        setError('Cover image must be JPG, PNG, or WebP.');
        setCoverFile(null);
        return;
      }
      if (f.size > 3 * 1024 * 1024) {
        setError('Cover image is too large. Maximum size is 3 MB.');
        setCoverFile(null);
        return;
      }
    }
    setCoverFile(f);
  };

  const becomeCreator = async () => {
    setSwitchBusy(true);
    setError('');
    try {
      const res = await api<{ user: any }>('/api/me/become-creator', { body: {} });
      setUser(res.user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSwitchBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const missing: string[] = [];
    if (!audioFile) missing.push('an audio file');
    else if (durationCheck === 'bad') {
      setError('Songs must be 20 seconds to 8 minutes long.');
      return;
    }
    if (title.trim().length < 2) missing.push('a title (at least 2 characters)');
    if (!genre) missing.push('a genre');
    if (!category) missing.push('a category');
    if (!declaration) missing.push('the category declaration');
    if (missing.length) {
      setError(`Please add ${missing.join(', ')}.`);
      return;
    }
    const fd = new FormData();
    fd.append('audio', audioFile as File);
    if (coverFile) fd.append('cover', coverFile);
    fd.append('title', title.trim());
    fd.append('genre', genre);
    fd.append('category', category);
    fd.append('lyrics', lyrics.trim());
    fd.append('explicit', explicit ? 'true' : 'false');
    fd.append('openGenre', openGenre ? 'true' : 'false');
    if (labelAnswer) fd.append('labelAnswer', labelAnswer);
    fd.append('hookStartSec', hookPicked ? String(hookStartSec) : '0');
    fd.append('declaration', 'true');

    setBusy(true);
    setUploadStage('uploading');
    setNormalizationOk(true);
    setDuplicateCheck('idle');
    const startedAt = Date.now();
    const cleanTitle = title.trim();
    try {
      const res = await api<{ song: Song; normalization: boolean }>('/api/songs', { body: fd });
      setNormalizationOk(res.normalization !== false);
      setUploadStage('done');
      await new Promise((r) => setTimeout(r, 900));
      refresh();
      navigate(`/song/${res.song.id}?uploaded=1`);
    } catch (err) {
      // A slow upload can reach the server but lose the reply on a weak connection.
      // Check the creator's songs before we report a failure.
      setError('The connection dropped while sending the file. Checking whether your song arrived…');
      let found: Song | null = null;
      for (let i = 0; i < 12 && !found; i += 1) {
        await new Promise((r) => setTimeout(r, 2500));
        try {
          const res = await api<{ songs: Song[] }>('/api/songs?creatorId=me');
          found =
            (res.songs || []).find((s) => {
              if (s.title !== cleanTitle) return false;
              const made = s.createdAt ? new Date(s.createdAt).getTime() : 0;
              return made >= startedAt - 5000;
            }) || null;
        } catch {
          // The connection is still weak. Try again.
        }
      }
      if (found) {
        setError('');
        setUploadStage('done');
        await new Promise((r) => setTimeout(r, 900));
        refresh();
        navigate(`/song/${found.id}?uploaded=1`);
        return;
      }
      const msg = errorMessage(err) || '';
      if (/already on stage|exact audio file/i.test(msg)) setDuplicateCheck('bad');
      if (/audio processing failed/i.test(msg)) setNormalizationOk(false);
      setUploadStage('idle');
      setError(`${msg || 'Could not upload the song.'} Your song did not finish uploading. Tap Send my song to the stage again.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <Sparkles className="spin-slow" size={28} />
          <h1 className="display">LOADING THE STUDIO…</h1>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Creator studio</span>
          <h1 className="display">LOG IN TO UPLOAD A SONG</h1>
          <p>Only creators can put songs on stage. Create a free account as a creator, or log in to your studio. Here is the gate before you sign up.</p>
          <UploadGateChecklist />
          <div className="gate-actions">
            <Link to="/login?next=%2Fupload" className="btn btn-gold btn-lg">
              Log in
            </Link>
            <Link to="/register?next=%2Fupload&role=creator" className="btn btn-outline btn-lg">
              Create creator account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (user.role === 'admin') {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Admin account</span>
          <h1 className="display">ADMIN ACCOUNTS CANNOT UPLOAD SONGS</h1>
          <p>Admin accounts only run the site. Use a creator account to upload songs and enter battles.</p>
          <div className="gate-actions">
            <Link to="/" className="btn btn-ghost btn-lg">
              Back to the stage
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (user.role === 'fan') {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Mic2 size={26} />
          </span>
          <span className="section-kicker">One click to the studio</span>
          <h1 className="display">YOU’RE IN THE CROWD. WANT TO GET ON STAGE?</h1>
          <p>
            Hi {user.name}. Your account is a fan account. Switch it to a creator account to upload songs and enter blind battles. You can still vote,
            chat, and follow creators exactly the same.
          </p>
          <UploadGateChecklist />
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          <div className="gate-actions">
            <button type="button" className="btn btn-gold btn-lg" onClick={becomeCreator} disabled={switchBusy}>
              <UserPlus size={18} /> {switchBusy ? 'Switching…' : 'Switch to a creator account'}
            </button>
            <Link to="/" className="btn btn-ghost btn-lg">
              Back to the stage
            </Link>
          </div>
          <p className="gate-fine">
            Free accounts can hold 5 active songs. Creator Pro raises that to 50 plus analytics, a verified badge, and 4
            battles monthly. Artist Store is a separate add-on.{' '}
            <Link to="/pricing" className="text-link">
              See all pricing
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="upload-page">
      <div className="container upload-head upload-head-art">
        <div>
          <span className="section-kicker">
            <UploadCloud size={14} /> Creator studio
          </span>
          <h1 className="display upload-title">PUT YOUR SONG ON STAGE</h1>
          <p>
            Released as <strong>{user.name}</strong> · {user.isPro ? 'Creator Pro' : 'Free plan'} · {user.songsCount}/{songLimit} active songs used
          </p>
        </div>
        <PageArt name="upload" />
      </div>

      <div className="container upload-layout">
        <form className="card upload-form" onSubmit={submit} noValidate>
          {error && (
            <div className="form-error form-error-big" role="alert">
              <AlertCircle size={18} />
              <span>{error}</span>
            </div>
          )}

          <section className="form-section">
            <div className="form-section-head">
              <span className="step-dot">1</span>
              <div>
                <h2>Audio file</h2>
                <p>MP3, WAV, or M4A · 20 seconds to 8 minutes · max 20 MB</p>
              </div>
            </div>
            {audioFile ? (
              <div className="file-card chosen">
                <span className="file-icon">
                  <FileAudio size={24} />
                </span>
                <div className="file-meta">
                  <strong>{audioFile.name}</strong>
                  <span>{formatBytes(audioFile.size)} · ready to upload</span>
                </div>
                <button
                  type="button"
                  className="file-remove"
                  onClick={() => {
                    setAudioFile(null);
                    if (audioRef.current) audioRef.current.value = '';
                  }}
                  aria-label="Remove audio file"
                >
                  <X size={18} />
                </button>
              </div>
            ) : (
              <button type="button" className="dropzone" onClick={() => audioRef.current?.click()}>
                <UploadCloud size={30} />
                <strong>Choose your audio file</strong>
                <span>Tap here to pick an MP3, WAV, or M4A from your device</span>
              </button>
            )}
            <input ref={audioRef} type="file" accept={audioAccept} onChange={pickAudio} className="sr-only" aria-label="Audio file" />

            <div className="auto-checks" aria-live="polite">
              <span className="auto-checks-note">Checked on this device</span>
              <span className={audioFile ? 'ok' : 'idle'}>
                {checkIcon(audioFile ? 'ok' : 'idle')} File type &amp; size
              </span>
              <span className={durationCheck}>{checkIcon(durationCheck)} Length 20s–8min</span>
              <span className="auto-checks-note">Done when you tap Send</span>
              <span className={uploadStage === 'uploading' ? 'reading' : uploadStage === 'done' ? (normalizationOk ? 'ok' : 'bad') : 'idle'}>
                {checkIcon(uploadStage === 'uploading' ? 'reading' : uploadStage === 'done' ? (normalizationOk ? 'ok' : 'bad') : 'idle', 'clock')}{' '}
                {uploadStage === 'done' && !normalizationOk ? 'Loudness was not normalized' : 'Loudness normalized to −14 LUFS'}
              </span>
              <span className={duplicateCheck === 'bad' ? 'bad' : uploadStage === 'uploading' ? 'reading' : uploadStage === 'done' ? 'ok' : 'idle'}>
                {checkIcon(duplicateCheck === 'bad' ? 'bad' : uploadStage === 'uploading' ? 'reading' : uploadStage === 'done' ? 'ok' : 'idle', 'clock')} Exact-duplicate scan
              </span>
            </div>
            {audioFile && audioPreviewUrl && (
              <HookPicker
                key={`${audioFile.name}:${audioFile.size}:${audioFile.lastModified}`}
                src={audioPreviewUrl}
                title={title.trim() || audioFile.name}
                duration={audioDuration}
                value={hookStartSec}
                picked={hookPicked}
                onChange={(sec, picked) => {
                  setHookStartSec(sec);
                  setHookPicked(picked);
                }}
              />
            )}
          </section>

          <section className="form-section">
            <div className="form-section-head">
              <span className="step-dot">2</span>
              <div>
                <h2>Song details</h2>
                <p>What the crowd sees while the battle is blind.</p>
              </div>
            </div>
            <div className="field-grid">
              <label className="field span-2">
                <span>Title</span>
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Neon Heartbeat" maxLength={100} required />
                <small className="field-hint">{title.trim().length}/100 · 2 characters minimum</small>
              </label>
              <label className="field">
                <span>Genre</span>
                <select value={genre} onChange={(e) => setGenre(e.target.value)} required>
                  <option value="">Pick a genre</option>
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <span>Cover image <em>optional</em></span>
                <div className="cover-picker">
                  {coverPreview ? (
                    <div className="cover-preview">
                      <img src={coverPreview} alt="Cover preview" />
                      <button
                        type="button"
                        className="file-remove"
                        onClick={() => {
                          setCoverFile(null);
                          if (coverRef.current) coverRef.current.value = '';
                        }}
                        aria-label="Remove cover image"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <span className="cover-placeholder">
                      <ImageIcon size={20} />
                    </span>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => coverRef.current?.click()}>
                    {coverFile ? 'Change cover' : 'Add cover'}
                  </button>
                  <input ref={coverRef} type="file" accept={coverAccept} onChange={pickCover} className="sr-only" aria-label="Cover image" />
                </div>
                <small className="field-hint">JPG, PNG, or WebP · max 3 MB. No cover? We add a stage card automatically.</small>
              </div>
              <div className="field span-2 open-genre-field">
                <label className="check-row">
                  <input type="checkbox" checked={openGenre} onChange={(e) => setOpenGenre(e.target.checked)} />
                  <span>
                    <strong>Open Genre (optional)</strong>
                    <small>
                      Leave this off and your song battles in {genre || 'its own genre'} only. Turn it on if you want to fight any genre on purpose. A
                      cross-genre battle still needs both songs to choose Open Genre. What-cha-Wanna-call-it battles What-cha-Wanna-call-it by default and can also choose
                      Open Genre.
                    </small>
                  </span>
                </label>
              </div>
              <label className="field span-2">
                <span>Lyrics <em>optional</em></span>
                <textarea
                  rows={4}
                  value={lyrics}
                  onChange={(e) => setLyrics(e.target.value)}
                  placeholder="Paste your lyrics here. They show on the song page after upload."
                  maxLength={8000}
                />
                <small className="field-hint">
                  {lyrics.length}/8,000 characters. Section tags like [Verse 1] show on the song page. Extra notes after a dash or colon are hidden. Example:
                  [Final Chorus – full energy] shows as [Final Chorus]. Tags with no section name are hidden.
                </small>
              </label>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={explicit} onChange={(e) => setExplicit(e.target.checked)} />
              <span>
                <strong>Explicit lyrics</strong>
                <small>Adds a small “E” tag to your song. It does not block the song from battles.</small>
              </span>
            </label>
          </section>

          <section className="form-section">
            <div className="form-section-head">
              <span className="step-dot">3</span>
              <div>
                <h2>Category declaration</h2>
                <p>You must declare how this song was made. The label stays hidden from voters until they vote or the battle ends.</p>
              </div>
            </div>
            <p className="field-hint">{CATEGORY_GUIDE}</p>
            <div className="label-helper">
              <p className="label-helper-question" id="label-helper-question">
                {LABEL_QUESTION}
              </p>
              <p className="label-helper-hint">{LABEL_QUESTION_HINT}</p>
              <div className="label-helper-options" role="radiogroup" aria-labelledby="label-helper-question">
                {LABEL_OPTIONS.map((opt) => {
                  const chosen = labelAnswer === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      className={`label-helper-option ${chosen ? 'active' : ''}`}
                      onClick={() => chooseLabelAnswer(opt.id, opt.category)}
                    >
                      <span className="label-helper-dot">{chosen && <Check size={12} />}</span>
                      <span className="label-helper-option-text">
                        <strong>{opt.title}</strong>
                        <small>{opt.text}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
              {suggested && (
                <p className="label-helper-result" role="status">
                  {category === suggested ? (
                    <>
                      Label set to <strong>{suggested}</strong>. Tap another answer to change it.
                    </>
                  ) : (
                    <>
                      You picked <strong>{category || 'no label yet'}</strong>. The helper suggested <strong>{suggested}</strong>. We keep your answer as a
                      note for review.
                    </>
                  )}
                </p>
              )}
            </div>
            <div className="declaration-box">
              <label className="check-row">
                <input type="checkbox" checked={declaration} onChange={(e) => setDeclaration(e.target.checked)} required />
                <span>
                  <strong>I declare this category is accurate.</strong>
                  <small>
                    I understand that a wrong label can be corrected, the song hidden, entry fees and prizes forfeited, and repeat mislabels can close my
                    creator account. Keep prompts, project files, stems, or session notes as proof; the stage may ask for them in a review.
                  </small>
                </span>
              </label>
            </div>
          </section>

          <div className="upload-submit">
            <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={busy}>
              {busy ? (
                <>
                  <Sparkles size={18} className="spin-slow" /> Normalizing loudness &amp; scanning…
                </>
              ) : (
                <>
                  <UploadCloud size={19} /> Send my song to the stage
                </>
              )}
            </button>
            <p>
              <Info size={14} /> After upload you can enter a blind battle right away. Left/right side is decided by random side placement.
            </p>
          </div>
        </form>

        <aside className="upload-aside">
          <div className="card aside-card">
            <span className="section-kicker">
              <ShieldCheck size={14} /> Stage rules
            </span>
            <h3>Keep it honest.</h3>
            <ul className="aside-list">
              <li>Songs battle their own genre by default. Open Genre is a choice, never a force.</li>
              <li>Declare the genre and category you truly believe fit the song. A wrong genre can be flagged for human review.</li>
              <li>Use only audio you own or have permission to use.</li>
              <li>No duplicate uploads. Exact files are blocked automatically.</li>
              <li>Artists cannot chat in their own blind battle until the reveal.</li>
              <li>Money never buys votes or wins on this stage.</li>
            </ul>
          </div>
          <div className="card aside-card aside-pro">
            <span className="section-kicker">
              <Sparkles size={14} /> {user.isPro ? 'Creator Pro' : 'Free plan'}
            </span>
            <h3>
              {songLimit} active songs
            </h3>
            <p>
              You are using {user.songsCount} of {songLimit} slots.{' '}
              {user.isPro
                ? 'Creator Pro gives you 50 active songs, analytics, a custom profile, a verified badge, and early tournament access.'
                : 'Creator Pro adds 50 active songs, analytics, a custom profile, a verified badge, and early tournament access.'}
            </p>
            <Link to={user.isPro ? '/pro' : '/pro'} className="text-link">
              {user.isPro ? 'Open Creator Pro and analytics' : 'See Creator Pro'} <ArrowRight size={14} />
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
