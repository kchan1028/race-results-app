'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import { parseCsv } from '../../../../shared/import/csv';
import { glossary } from '../../../../content/help';
import { HelpTerm } from '../../../help/help-term';
import { HelpFrame } from '../../../help/page-help';
import styles from './event-setup.module.css';

const headings = ['Wave', 'Start', 'Laps', 'Distance metres', 'Categories'];
const draftKey = 'race-results-event-draft';
const retrySaveMessage = 'Couldn’t confirm the save. Retry to check the same event.';
const clubLoadMessage = 'Couldn’t load your organizations. Reload the page to try again.';
const draftStoreMessage = 'This browser could not keep the draft. Stay on this page until you create the event.';

function loadFailureMessage(savePending: boolean, clubsFailed: boolean, draftFailed: boolean) {
  return [
    savePending ? retrySaveMessage : '',
    clubsFailed ? clubLoadMessage : '',
    draftFailed ? draftStoreMessage : '',
  ].filter(Boolean).join(' ');
}

const timeZones = [
  ['America/Los_Angeles', 'Pacific'],
  ['America/Denver', 'Mountain'],
  ['America/Chicago', 'Central'],
  ['America/New_York', 'Eastern'],
  ['America/Phoenix', 'Arizona'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
] as const;
const setupSteps = ['Race day', 'Start waves', 'Bib numbers', 'Review', 'Riders'] as const;
type Category = { name: string; bibStart: string; bibEnd: string };
type Wave = { name: string; start: string; laps: string; distance: string; categories: Category[] };
type Organization = { id: string; name: string };
type Creation = Record<string, unknown>;
type Step = 1 | 2 | 3 | 4;

const blankCategory = (name = ''): Category => ({ name, bibStart: '', bibEnd: '' });
const blankWave = (): Wave => ({ name: '', start: '', laps: '', distance: '', categories: [blankCategory()] });

// A time input only shows HH:MM. A cell of 9:00 or 9:00:00 would otherwise look empty.
function clockTime(value: string) {
  const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match || Number(match[1]) > 23) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function nameProblem(value: string, label: string) {
  return value.trim() ? '' : `${label} is required. Spaces alone do not count.`;
}

function linkStatus(input: HTMLElement, shown: boolean) {
  const ids = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== 'setup-status');
  if (shown) ids.push('setup-status');
  if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
  else input.removeAttribute('aria-describedby');
}

function markName(input: HTMLInputElement) {
  const label = input.dataset.nameLabel ?? 'Name';
  const problem = input.required || input.value ? nameProblem(input.value, label) : '';
  input.setCustomValidity(problem);
  const invalid = problem !== '' && input.matches(':user-invalid');
  input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
  linkStatus(input, invalid);
  return problem;
}

function isNameAsk(message: string) {
  return message.endsWith('is required. Spaces alone do not count.');
}

function nextNameAsk(form: HTMLFormElement | null) {
  return [...form?.querySelectorAll<HTMLInputElement>('[data-name-label]') ?? []]
    .find((field) => field.validationMessage)?.validationMessage ?? '';
}

function firstBlank(dayName: string, venue: string, waves: Wave[]) {
  if (!dayName.trim()) return { message: nameProblem(dayName, 'Event name'), step: 1 as Step };
  if (!venue.trim()) return { message: nameProblem(venue, 'Venue'), step: 1 as Step };
  for (const field of waves) {
    if (!field.name.trim()) return { message: nameProblem(field.name, 'Wave name'), step: 2 as Step };
    if (!field.categories.some((category) => category.name.trim())) {
      return { message: nameProblem('', 'Category name'), step: 2 as Step };
    }
  }
}

function repeatedCategory(waves: Wave[]) {
  const seen = new Map<string, string>();
  for (const field of waves) {
    for (const category of field.categories) {
      const trimmed = category.name.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const earlier = seen.get(key);
      if (earlier) return earlier;
      seen.set(key, trimmed);
    }
  }
  return '';
}

function repeatAsk(name: string) {
  return `${name} is used more than once. Each category needs its own name.`;
}

function isRepeatAsk(message: string) {
  return message.endsWith('is used more than once. Each category needs its own name.');
}

function repeatedName(message: string) {
  return message.slice(0, message.indexOf(' is used more than once.')).trim();
}

// Flag the matching boxes after submit. Typing clears the flag once the names differ.
function markRepeat(form: HTMLFormElement, ask: string, focus: boolean) {
  const key = repeatedName(ask).toLowerCase();
  let first: HTMLInputElement | undefined;
  form.querySelectorAll<HTMLInputElement>('[data-name-label="Category name"]').forEach((input) => {
    const match = key !== '' && input.value.trim().toLowerCase() === key;
    if (!match) {
      if (isRepeatAsk(input.validationMessage)) input.setCustomValidity('');
      if (!input.validationMessage && input.value.trim()) {
        input.setAttribute('aria-invalid', 'false');
        linkStatus(input, false);
      }
      return;
    }
    input.setCustomValidity(ask);
    input.setAttribute('aria-invalid', 'true');
    linkStatus(input, true);
    first ??= input;
  });
  if (focus) first?.focus();
}

function wallParts(ms: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const map = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const hour = Number(map.hour);
  return {
    year: Number(map.year), month: Number(map.month), day: Number(map.day),
    hour: hour === 24 ? 0 : hour, minute: Number(map.minute),
  };
}

function zoneOffset(ms: number, zone: string) {
  const wall = wallParts(ms, zone);
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) - ms;
}

// A spring-forward gap is not a real local time. A repeated fall-back hour still is.
function clockSkips(day: string, time: string, zone: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!dateMatch || !timeMatch || !timeZones.some(([value]) => value === zone)) return false;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const date = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const probe = new Date(Date.UTC(year, month - 1, date));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== date) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    return false;
  }
  const guess = Date.UTC(year, month - 1, date, hour, minute);
  const utc = guess - zoneOffset(guess - zoneOffset(guess, zone), zone);
  const wall = wallParts(utc, zone);
  return wall.year !== year || wall.month !== month || wall.day !== date || wall.hour !== hour || wall.minute !== minute;
}

function skippedWave(day: string, zone: string, waves: Wave[]) {
  for (const field of waves) {
    const start = field.start.slice(0, 5);
    if (clockSkips(day, start, zone)) return { name: field.name.trim(), start };
  }
}

function skipAsk(name: string, start: string) {
  return `${name} starts at ${start}. The local clock skips that time. Choose another time.`;
}

function isSkipAsk(message: string) {
  return message.endsWith('The local clock skips that time. Choose another time.');
}

function skippedClock(message: string) {
  const lead = message.slice(0, message.indexOf('. The local clock skips that time.'));
  const at = lead.lastIndexOf(' starts at ');
  return at < 0 ? '' : lead.slice(at + ' starts at '.length).trim();
}

function markSkip(form: HTMLFormElement, ask: string, focus: boolean) {
  const start = skippedClock(ask);
  let first: HTMLInputElement | undefined;
  form.querySelectorAll<HTMLInputElement>('input[type="time"]').forEach((input) => {
    const match = start !== '' && input.value.slice(0, 5) === start;
    if (!match) {
      if (isSkipAsk(input.validationMessage)) input.setCustomValidity('');
      if (!input.validationMessage && input.value) {
        input.setAttribute('aria-invalid', 'false');
        linkStatus(input, false);
      }
      return;
    }
    input.setCustomValidity(ask);
    input.setAttribute('aria-invalid', 'true');
    linkStatus(input, true);
    first ??= input;
  });
  if (focus) first?.focus();
}

function missingStart(waves: Wave[]) {
  for (const field of waves) {
    const name = field.name.trim();
    if (!name || field.start.trim()) continue;
    return { name };
  }
}

function startAsk(name: string) {
  return `${name} needs a start time.`;
}

function isStartAsk(message: string) {
  return message.endsWith(' needs a start time.');
}

function startWaveName(message: string) {
  return isStartAsk(message) ? message.slice(0, -' needs a start time.'.length) : '';
}

function markStart(form: HTMLFormElement, ask: string, focus: boolean) {
  const name = startWaveName(ask);
  let first: HTMLInputElement | undefined;
  form.querySelectorAll<HTMLInputElement>('input[type="time"]').forEach((input) => {
    const waveName = input.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
    const match = name !== '' && waveName === name && !input.value.trim();
    if (!match) {
      if (isStartAsk(input.validationMessage)) input.setCustomValidity('');
      if (!input.validationMessage && input.value) {
        input.setAttribute('aria-invalid', 'false');
        linkStatus(input, false);
      }
      return;
    }
    input.setCustomValidity(ask);
    input.setAttribute('aria-invalid', 'true');
    linkStatus(input, true);
    first ??= input;
  });
  if (focus) first?.focus();
}

// The stored start is milliseconds from 1970-01-01 UTC. An earlier instant cannot be saved.
function localUtc(day: string, time: string, zone: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.slice(0, 5));
  if (!dateMatch || !timeMatch || !timeZones.some(([value]) => value === zone)) return Number.NaN;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const date = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const probe = new Date(Date.UTC(year, month - 1, date));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== date) return Number.NaN;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    return Number.NaN;
  }
  const guess = Date.UTC(year, month - 1, date, hour, minute);
  return guess - zoneOffset(guess - zoneOffset(guess, zone), zone);
}

function earlyWave(day: string, zone: string, waves: Wave[]) {
  for (const field of waves) {
    const name = field.name.trim();
    if (!name) continue;
    const start = field.start.slice(0, 5);
    const utc = localUtc(day, start, zone);
    if (Number.isFinite(utc) && utc < 0) return { name, start };
  }
}

function earlyAsk(name: string) {
  return `${name} starts before this page can store. Choose a later date or time.`;
}

function isEarlyAsk(message: string) {
  return message.endsWith('Choose a later date or time.');
}

function markEarly(form: HTMLFormElement, ask: string, focus: boolean) {
  const input = form.querySelector<HTMLInputElement>('#event-date');
  if (!input) return;
  if (!ask) {
    if (isEarlyAsk(input.validationMessage)) input.setCustomValidity('');
    if (!input.validationMessage && input.value) {
      input.setAttribute('aria-invalid', 'false');
      linkStatus(input, false);
    }
    return;
  }
  input.setCustomValidity(ask);
  input.setAttribute('aria-invalid', 'true');
  linkStatus(input, true);
  if (focus) input.focus();
}

function dateAsk() {
  return 'Choose an event date.';
}

function isDateAsk(message: string) {
  return message.endsWith('Choose an event date.');
}

function markDate(form: HTMLFormElement, ask: string, focus: boolean) {
  const input = form.querySelector<HTMLInputElement>('#event-date');
  if (!input) return;
  if (!ask) {
    if (isDateAsk(input.validationMessage)) input.setCustomValidity('');
    if (!input.validationMessage && input.value) {
      input.setAttribute('aria-invalid', 'false');
      linkStatus(input, false);
    }
    return;
  }
  input.setCustomValidity(ask);
  input.setAttribute('aria-invalid', 'true');
  linkStatus(input, true);
  if (focus) input.focus();
}

function clubAsk() {
  return 'Choose a club.';
}

function isClubAsk(message: string) {
  return message.endsWith('Choose a club.');
}

function markClub(form: HTMLFormElement, ask: string, focus: boolean) {
  const input = form.querySelector<HTMLSelectElement>('#organization');
  if (!input) return;
  if (!ask) {
    if (isClubAsk(input.validationMessage)) input.setCustomValidity('');
    if (!input.validationMessage && input.value) {
      input.setAttribute('aria-invalid', 'false');
      linkStatus(input, false);
    }
    return;
  }
  input.setCustomValidity(ask);
  input.setAttribute('aria-invalid', 'true');
  linkStatus(input, true);
  if (focus) input.focus();
}

const integerMax = 2147483647;

// Postgres stores laps and distance as integers. 12.0 and 56,000 are that integer. 12.5 is not.
function wholeNumber(value: string) {
  let text = value.trim();
  if (/^\d{1,3}(,\d{3})+(\.0+)?$/.test(text)) text = text.replace(/,/g, '');
  const zeros = /^(\d+)\.0+$/.exec(text);
  if (zeros) text = zeros[1];
  if (!/^\d+$/.test(text)) return '';
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < 1 || number > integerMax) return '';
  return String(number);
}

function measureAsk(name: string, raw: string, unit: string) {
  return raw ? `${name} needs a whole number of ${unit}.` : `${name} needs a number of ${unit}.`;
}

function isMeasureAsk(message: string) {
  return / needs a (whole )?number of (laps|metres)\.$/.test(message);
}

function measureWaveName(message: string) {
  const match = / needs a (whole )?number of (laps|metres)\.$/.exec(message);
  return match ? message.slice(0, match.index) : '';
}

function badMeasure(discipline: string, waves: Wave[]) {
  const road = discipline === 'road';
  const unit = road ? 'metres' : 'laps';
  for (const field of waves) {
    const raw = (road ? field.distance : field.laps).trim();
    if (wholeNumber(raw)) continue;
    return measureAsk(field.name.trim(), raw, unit);
  }
  return '';
}

function countedWaves(discipline: string, waves: Wave[]) {
  const road = discipline === 'road';
  return waves.map((field) => {
    const raw = road ? field.distance : field.laps;
    const counted = wholeNumber(raw);
    if (!counted || counted === raw) return field;
    return road ? { ...field, distance: counted } : { ...field, laps: counted };
  });
}

function markMeasure(form: HTMLFormElement, ask: string, focus: boolean) {
  const name = measureWaveName(ask);
  const metres = / of metres\.$/.test(ask);
  const laps = / of laps\.$/.test(ask);
  let first: HTMLInputElement | undefined;
  form.querySelectorAll<HTMLInputElement>('input[id^="distance-"], input[id^="laps-"]').forEach((input) => {
    const kind = input.id.startsWith('distance-') ? 'metres' : 'laps';
    const waveName = input.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
    const match = name !== '' && waveName === name && !wholeNumber(input.value)
      && ((metres && kind === 'metres') || (laps && kind === 'laps'));
    if (!match) {
      if (isMeasureAsk(input.validationMessage)) input.setCustomValidity('');
      if (!input.validationMessage && input.value) {
        input.setAttribute('aria-invalid', 'false');
        linkStatus(input, false);
      }
      return;
    }
    input.setCustomValidity(ask);
    input.setAttribute('aria-invalid', 'true');
    linkStatus(input, true);
    first ??= input;
  });
  if (focus) first?.focus();
}

const standardCrit = (): Wave[] => [
  { name: 'Juniors', start: '08:00', laps: '15', distance: '', categories: [blankCategory('Junior')] },
  { name: 'Women', start: '09:00', laps: '25', distance: '', categories: [blankCategory('Women')] },
  { name: 'Men', start: '10:00', laps: '30', distance: '', categories: [blankCategory('Men')] },
];
const standardRoad = (): Wave[] => [
  { name: 'Women', start: '09:00', laps: '', distance: '56000', categories: [blankCategory('Women')] },
  { name: 'Men', start: '09:10', laps: '', distance: '80000', categories: [blankCategory('Men')] },
];

function isCategory(value: unknown): value is Category {
  if (!value || typeof value !== 'object') return false;
  const category = value as Category;
  return typeof category.name === 'string' && typeof category.bibStart === 'string' && typeof category.bibEnd === 'string';
}

function isWave(value: unknown): value is Wave {
  if (!value || typeof value !== 'object') return false;
  const wave = value as Wave;
  return typeof wave.name === 'string' && typeof wave.start === 'string' && typeof wave.laps === 'string'
    && typeof wave.distance === 'string' && Array.isArray(wave.categories) && wave.categories.every(isCategory);
}

function readCreation(value: unknown): Creation | undefined {
  if (!value || typeof value !== 'object') return;
  const request = value as Record<string, unknown>;
  if (typeof request.target_organization !== 'string' || typeof request.new_event_id !== 'string'
    || typeof request.event_name !== 'string' || typeof request.event_day !== 'string'
    || typeof request.event_venue !== 'string' || typeof request.event_timezone !== 'string'
    || (request.event_discipline !== 'criterium' && request.event_discipline !== 'road')
    || !Array.isArray(request.waves)) return;
  return {
    target_organization: request.target_organization,
    new_event_id: request.new_event_id,
    event_name: request.event_name,
    event_day: request.event_day,
    event_venue: request.event_venue,
    event_timezone: request.event_timezone,
    event_discipline: request.event_discipline,
    waves: request.waves,
  };
}

function readDraft(raw: string) {
  try {
    const draft = JSON.parse(raw) as Partial<{
      step: Step; name: string; date: string; venue: string; discipline: string; timezone: string;
      organization: string; waves: Wave[]; pending: unknown;
    }>;
    if (![1, 2, 3, 4].includes(draft.step ?? 0) || !Array.isArray(draft.waves) || !draft.waves.every(isWave)) return;
    return {
      step: draft.step as Step,
      name: typeof draft.name === 'string' ? draft.name : '',
      date: typeof draft.date === 'string' ? draft.date : '',
      venue: typeof draft.venue === 'string' ? draft.venue : '',
      discipline: draft.discipline === 'road' ? 'road' : 'criterium',
      timezone: timeZones.find(([value]) => value === draft.timezone)?.[0] ?? 'America/Los_Angeles',
      organization: typeof draft.organization === 'string' ? draft.organization : '',
      waves: draft.waves.length ? draft.waves : [blankWave()],
      pending: readCreation(draft.pending),
    };
  } catch {
    return;
  }
}

function joinedAnd(items: string[]) {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

function writtenDate(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

function numberCategories(waves: Wave[]) {
  let next = 1;
  return waves.map((wave) => ({
    ...wave,
    categories: wave.categories.map((category) => {
      if (!category.name.trim()) return category;
      const start = next;
      const end = next + 99;
      next = end + 1;
      return { ...category, bibStart: String(start), bibEnd: String(end) };
    }),
  }));
}

function reviewCopy(day: { name: string; date: string; venue: string; discipline: string; timezone: string }, waves: Wave[]) {
  const zone = timeZones.find(([value]) => value === day.timezone)?.[1] ?? day.timezone;
  const kind = day.discipline === 'road' ? 'road race' : 'criterium';
  const intro = `This ${kind} is ${day.name.trim()} on ${writtenDate(day.date)} at ${day.venue.trim()}, ${zone} time.`;
  const described = waves.map((wave) => {
    const categories = wave.categories.map((category) => category.name.trim()).filter(Boolean);
    const measure = day.discipline === 'road' ? `${wave.distance} metres` : `${wave.laps} laps`;
    const who = categories.length ? joinedAnd(categories) : 'no category yet';
    return `${wave.name.trim() || 'A wave'} starts at ${wave.start || 'a missing time'} for ${measure} with ${who}.`;
  });
  const named = waves.flatMap((wave) => wave.categories.filter((category) => category.name.trim()));
  const filled = named.filter((category) => category.bibStart && category.bibEnd);
  const ranges = filled.length
    ? `Bib ranges: ${joinedAnd(filled.map((category) => `${category.name.trim()} ${category.bibStart} to ${category.bibEnd}`))}.`
    : 'No bib ranges are set. You can assign bibs when you import riders.';
  const missing = named.length - filled.length;
  const gap = filled.length && missing ? ` ${missing === 1 ? 'One category has' : `${missing} categories have`} no range.` : '';
  const backwards = filled.some((category) => Number(category.bibStart) > Number(category.bibEnd));
  const order = backwards ? ' A range ends before it starts.' : '';
  return `${intro} ${described.join(' ')} ${ranges}${gap}${order} Creating the event saves the race day and the waves. It does not add riders, and it does not store the bib ranges.`;
}

function SetupSteps({ current }: { current: number }) {
  return (
    <nav aria-label="Setup steps">
      <ol className={styles.steps}>
        {setupSteps.map((label, index) => (
          <li key={label} aria-current={index + 1 === current ? 'step' : undefined}>{index + 1}. {label}</li>
        ))}
      </ol>
    </nav>
  );
}

export default function NewEventPage() {
  const client = browserSupabase();
  const [session, setSession] = useState<Session | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, next) => setSession(next)).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <HelpFrame page="createEvent">
      <main>
        <h1 id="create-event-heading">Create an event</h1>
        {!client ? <p>Event setup isn’t configured.</p>
          : session === undefined ? <p role="status">Checking staff sign-in…</p>
          : !session ? <p><Link href="/sign-in">Sign in to create an event</Link></p>
          : <EventForm key={session.user.id} client={client} token={session.access_token} />}
      </main>
    </HelpFrame>
  );
}

function EventForm({ client, token }: { client: SupabaseClient; token: string }) {
  const [organizations, setOrganizations] = useState<Organization[]>();
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<Step>(1);
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [venue, setVenue] = useState('');
  const [discipline, setDiscipline] = useState('criterium');
  const [timezone, setTimezone] = useState('America/Los_Angeles');
  const [organization, setOrganization] = useState('');
  const [fields, setFields] = useState<Wave[]>([blankWave()]);
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState<Creation>();
  const pendingNow = useRef(pending);
  pendingNow.current = pending;
  const clubsFailedNow = useRef(false);
  const draftFailedNow = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const writing = useRef(false);
  const moved = useRef(false);
  const nameAnnounce = useRef(0);
  const road = discipline === 'road';
  const locked = !!pending || reading;
  const club = organizations?.length === 1 ? organizations[0].id : organization;

  useEffect(() => {
    const draft = readDraft(sessionStorage.getItem(draftKey) ?? '');
    if (draft) {
      setName(draft.name);
      setDate(draft.date);
      setVenue(draft.venue);
      setDiscipline(draft.discipline);
      setTimezone(draft.timezone);
      setOrganization(draft.organization);
      setFields(draft.waves);
      if (draft.pending) {
        pendingNow.current = draft.pending;
        setPending(draft.pending);
        setStep(4);
        setMessage(retrySaveMessage);
      } else setStep(draft.step);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || saved) return;
    const draft = {
      step, name, date, venue, discipline, timezone, organization, waves: fields,
      ...(pending ? { pending } : {}),
    };
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft));
      draftFailedNow.current = false;
    } catch {
      draftFailedNow.current = true;
      setMessage(loadFailureMessage(!!pending, clubsFailedNow.current, true));
    }
  }, [ready, saved, step, name, date, venue, discipline, timezone, organization, fields, pending]);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      const { data, error } = await client.rpc('list_my_event_setup_organizations')
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal);
      if (request.signal.aborted) return;
      setOrganizations(data ?? []);
      if (error) {
        clubsFailedNow.current = true;
        setMessage(loadFailureMessage(!!pendingNow.current, true, draftFailedNow.current));
      } else clubsFailedNow.current = false;
    })();
    return () => request.abort();
  }, [client, token]);

  useEffect(() => {
    if (!moved.current) {
      moved.current = true;
      return;
    }
    const region = document.getElementById('setup-step');
    const target = region?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea, h2');
    target?.focus();
  }, [step, saved]);

  useEffect(() => {
    const form = document.querySelector('form[aria-labelledby="create-event-heading"]');
    if (!(form instanceof HTMLFormElement)) return;
    if (step === 2 && isStartAsk(message)) {
      markDate(form, '', false);
      markClub(form, '', false);
      markSkip(form, '', false);
      markMeasure(form, '', false);
      markStart(form, message, true);
      return;
    }
    if (step === 2 && isRepeatAsk(message)) {
      markDate(form, '', false);
      markClub(form, '', false);
      markStart(form, '', false);
      markSkip(form, '', false);
      markRepeat(form, message, true);
      return;
    }
    if (step === 2 && isSkipAsk(message)) {
      markDate(form, '', false);
      markClub(form, '', false);
      markStart(form, '', false);
      markSkip(form, message, true);
      return;
    }
    if (step === 2 && isMeasureAsk(message)) {
      markDate(form, '', false);
      markClub(form, '', false);
      markStart(form, '', false);
      markSkip(form, '', false);
      markMeasure(form, message, true);
      return;
    }
    if (step === 1 && isDateAsk(message)) {
      markEarly(form, '', false);
      markClub(form, '', false);
      markDate(form, message, true);
      return;
    }
    if (step === 1 && isClubAsk(message)) {
      markDate(form, '', false);
      markEarly(form, '', false);
      markClub(form, message, true);
      return;
    }
    if (step === 1 && isEarlyAsk(message)) {
      markDate(form, '', false);
      markClub(form, '', false);
      markEarly(form, message, true);
      return;
    }
    form.querySelectorAll<HTMLInputElement>('[data-name-label="Category name"]').forEach((input) => {
      if (isRepeatAsk(input.validationMessage)) input.setCustomValidity('');
      if (!input.validationMessage && input.value.trim()) {
        input.setAttribute('aria-invalid', 'false');
        linkStatus(input, false);
      }
    });
    markStart(form, '', false);
    markSkip(form, '', false);
    markMeasure(form, '', false);
    markDate(form, '', false);
    markClub(form, '', false);
    markEarly(form, '', false);
  }, [message, step]);

  function changeWave(index: number, patch: Partial<Wave>) {
    setFields((current) => current.map((wave, position) => position === index ? { ...wave, ...patch } : wave));
  }

  function changeCategory(index: number, place: number, patch: Partial<Category>) {
    setFields((current) => current.map((wave, position) => position === index ? {
      ...wave,
      categories: wave.categories.map((category, spot) => spot === place ? { ...category, ...patch } : category),
    } : wave));
  }

  async function loadFields(file: File) {
    setReading(true);
    setMessage('');
    try {
      const [header, ...rows] = parseCsv(await file.text());
      if (header?.cells.map((cell) => cell.trim().toLowerCase()).join(',') !== headings.join(',').toLowerCase() || !rows.length) {
        throw new Error('Use the listed headings and include at least one start wave.');
      }
      const loaded = rows.map(({ row, cells }) => {
        if (cells.length !== headings.length) throw new Error(`Row ${row} needs five columns.`);
        const [waveName, start, laps, distance, listed] = cells.map((cell) => cell.trim());
        const startTime = clockTime(start);
        if (!startTime) throw new Error(`Row ${row} needs a start time like 09:00.`);
        const categories = listed.split('|').map((item) => item.trim()).filter(Boolean).map((item) => blankCategory(item));
        return {
          name: waveName, start: startTime,
          laps: wholeNumber(laps) || laps,
          distance: wholeNumber(distance) || distance,
          categories: categories.length ? categories : [blankCategory()],
        };
      });
      if (loaded.every((wave) => wave.laps && !wave.distance)) setDiscipline('criterium');
      else if (loaded.every((wave) => wave.distance && !wave.laps)) setDiscipline('road');
      setFields(loaded);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Couldn’t read the spreadsheet.');
    } finally {
      setReading(false);
    }
  }

  useEffect(() => () => window.clearTimeout(nameAnnounce.current), []);

  function reportName(field: HTMLInputElement) {
    const problem = markName(field);
    if (!problem) return;
    const form = field.form;
    setMessage((current) => (!current || isNameAsk(current)) ? nextNameAsk(form) || problem : current);
  }

  function syncName(input: HTMLInputElement) {
    markName(input);
    window.clearTimeout(nameAnnounce.current);
    const form = input.form;
    if (form && isRepeatAsk(message)) {
      const typed = [...form.querySelectorAll<HTMLInputElement>('[data-name-label="Category name"]')];
      const still = repeatedCategory([{ ...blankWave(), categories: typed.map((field) => blankCategory(field.value)) }]);
      if (!still) {
        setMessage('');
        return;
      }
      markRepeat(form, message, false);
      return;
    }
    if (form && isStartAsk(message)) {
      markStart(form, message, false);
      return;
    }
    if (form && isSkipAsk(message)) {
      markSkip(form, message, false);
      return;
    }
    if (form && isMeasureAsk(message)) {
      markMeasure(form, message, false);
      return;
    }
    if (form && isDateAsk(message)) {
      markDate(form, message, false);
      return;
    }
    if (form && isClubAsk(message)) {
      markClub(form, message, false);
      return;
    }
    if (form && isEarlyAsk(message)) {
      markEarly(form, message, false);
      return;
    }
    const next = nextNameAsk(form);
    if (!next) {
      setMessage('');
      return;
    }
    if (!isNameAsk(message)) return;
    // The next blank name replaces the one they just filled. Wait so that sentence is not read over the field.
    nameAnnounce.current = window.setTimeout(() => {
      setMessage((latest) => (isNameAsk(latest) ? nextNameAsk(form) : latest));
    }, 500);
  }

  function syncStart(input: HTMLInputElement) {
    const form = input.form;
    if (!form) return;
    if (isStartAsk(message)) {
      const waveName = input.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
      if (input.value.trim() && waveName === startWaveName(message)) {
        setMessage('');
        return;
      }
      markStart(form, message, false);
      return;
    }
    if (!isSkipAsk(message)) return;
    const times = [...form.querySelectorAll<HTMLInputElement>('input[type="time"]')];
    const names = [...form.querySelectorAll<HTMLInputElement>('[data-name-label="Wave name"]')];
    const waves = times.map((field, index) => ({ ...blankWave(), name: names[index]?.value ?? '', start: field.value.slice(0, 5) }));
    if (!skippedWave(date, timezone, waves)) {
      setMessage('');
      return;
    }
    markSkip(form, message, false);
  }

  function syncMeasure(input: HTMLInputElement) {
    if (!isMeasureAsk(message)) return;
    const form = input.form;
    if (!form) return;
    const waveName = input.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
    if (wholeNumber(input.value) && waveName === measureWaveName(message)) {
      setMessage('');
      return;
    }
    markMeasure(form, message, false);
  }

  function syncClub(select: HTMLSelectElement) {
    const form = select.form;
    if (!form || !isClubAsk(message)) return;
    if (select.value.trim()) {
      markClub(form, '', false);
      setMessage('');
      return;
    }
    markClub(form, message, false);
  }

  function syncEarly(form: HTMLFormElement | null) {
    if (!form) return;
    if (isClubAsk(message)) {
      markClub(form, message, false);
      return;
    }
    if (isDateAsk(message)) {
      const typed = form.querySelector<HTMLInputElement>('#event-date')?.value ?? '';
      if (typed.trim()) {
        markDate(form, '', false);
        setMessage('');
        return;
      }
      markDate(form, message, false);
      return;
    }
    if (!isEarlyAsk(message)) return;
    const day = form.querySelector<HTMLInputElement>('#event-date')?.value ?? '';
    const zone = form.querySelector<HTMLSelectElement>('#event-timezone')?.value ?? '';
    if (!earlyWave(day, zone, fields)) {
      markEarly(form, '', false);
      setMessage('');
      return;
    }
    markEarly(form, message, false);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = firstBlank(name, venue, fields);
    if (problem && (step >= problem.step)) {
      setMessage(problem.message);
      if (problem.step !== step) setStep(problem.step);
      return;
    }
    if (step >= 2) {
      const missing = missingStart(fields);
      if (missing) {
        const ask = startAsk(missing.name);
        setMessage(ask);
        if (step === 2) markStart(event.currentTarget, ask, true);
        else setStep(2);
        return;
      }
      const repeated = repeatedCategory(fields);
      if (repeated) {
        const ask = repeatAsk(repeated);
        setMessage(ask);
        if (step === 2) markRepeat(event.currentTarget, ask, true);
        else setStep(2);
        return;
      }
      const skipped = skippedWave(date, timezone, fields);
      if (skipped) {
        const ask = skipAsk(skipped.name, skipped.start);
        setMessage(ask);
        if (step === 2) markSkip(event.currentTarget, ask, true);
        else setStep(2);
        return;
      }
      const ask = badMeasure(discipline, fields);
      if (ask) {
        setMessage(ask);
        if (step === 2) markMeasure(event.currentTarget, ask, true);
        else setStep(2);
        return;
      }
    }
    if (!date.trim()) {
      const ask = dateAsk();
      setMessage(ask);
      if (step === 1) markDate(event.currentTarget, ask, true);
      else setStep(1);
      return;
    }
    if ((organizations?.length ?? 0) > 1 && !organization.trim()) {
      const ask = clubAsk();
      setMessage(ask);
      if (step === 1) markClub(event.currentTarget, ask, true);
      else setStep(1);
      return;
    }
    const early = earlyWave(date, timezone, fields);
    if (early) {
      const ask = earlyAsk(early.name);
      setMessage(ask);
      if (step === 1) markEarly(event.currentTarget, ask, true);
      else setStep(1);
      return;
    }
    const counted = step >= 2 ? countedWaves(discipline, fields) : fields;
    if (counted.some((wave, index) => wave.laps !== fields[index].laps || wave.distance !== fields[index].distance)) {
      setFields(counted);
    }
    if (step !== 4) {
      setMessage('');
      setStep((current) => (current < 4 ? (current + 1) as Step : current));
      return;
    }
    if (writing.current || reading) return;
    const request = pending ?? {
      target_organization: club, new_event_id: crypto.randomUUID(),
      event_name: name, event_day: date, event_venue: venue,
      event_timezone: timezone, event_discipline: discipline,
      waves: counted.map(({ categories, laps, distance, start, ...field }) => ({
        ...field, start: start.slice(0, 5),
        laps: discipline === 'criterium' ? (laps || null) : null,
        distance: discipline === 'road' ? (distance || null) : null,
        categories: categories.map((category) => category.name.trim()).filter(Boolean),
      })),
    };
    writing.current = true;
    setPending(request);
    setSaving(true);
    setMessage('');
    try {
      const { data: id, error } = await client.rpc('create_organized_event', request)
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(AbortSignal.timeout(15_000));
      if (!error && typeof id === 'string') {
        sessionStorage.removeItem(draftKey);
        setSaved(id);
      } else if (error?.code && /^[0-9A-Z]{5}$/.test(error.code)) {
        setPending(undefined);
        setMessage(error.code === '22023' || error.code === '42501'
          ? error.message : 'Error: each start wave needs a name, a start time, at least one category, and laps for a criterium or a distance for a road race.');
      } else setMessage(retrySaveMessage);
    } catch {
      setMessage(retrySaveMessage);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  if (!organizations && !pending) return <p role="status">Loading organizations…</p>;
  if (!organizations?.length && !pending) return <p role="status">{message || 'You aren’t assigned to create events for an organization.'}</p>;
  const clubs = organizations ?? [];
  if (saved) {
    return (
      <>
        <SetupSteps current={5} />
        <section id="setup-step" className={styles.plainSummary} aria-labelledby="riders-heading">
          <h2 id="riders-heading" tabIndex={-1}>Add riders</h2>
          <p role="status">Event created. <Link href={`/admin/import?event=${saved}`}>Import riders</Link> · <Link href={`/admin/events/visibility?event=${saved}`}>Manage visibility</Link></p>
          <p>{reviewCopy({ name, date, venue, discipline, timezone }, fields).replace(/Creating the event[\s\S]*$/, 'Use the bib ranges above when you fill in the rider file.')}</p>
        </section>
      </>
    );
  }

  return (
    <form className="stack" aria-labelledby="create-event-heading" onSubmit={create} onClick={(event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (!(button instanceof HTMLButtonElement) || button.type !== 'submit') return;
      const form = event.currentTarget;
      form.querySelectorAll<HTMLInputElement>('[data-name-label]').forEach((input) => markName(input));
      const nameField = [...form.querySelectorAll<HTMLInputElement>('[data-name-label]')].find((input) => input.validationMessage);
      const time = [...form.querySelectorAll<HTMLInputElement>('input[type="time"]')].find((input) => !input.validity.valid);
      const measure = [...form.querySelectorAll<HTMLInputElement>('input[id^="laps-"], input[id^="distance-"]')].find((input) => !input.validity.valid);
      const dateField = form.querySelector<HTMLInputElement>('#event-date');
      // A complete early date is invalid only because of its own sentence. A half-typed date is badInput.
      const unfinishedDate = Boolean(dateField?.validity.badInput);
      if (nameField) {
        // The time and the laps or distance sit above the category, and the date sits above the venue, so an unfinished value would hide the name sentence.
        if (time || measure || unfinishedDate) {
          event.preventDefault();
          nameField.setAttribute('aria-invalid', 'true');
          linkStatus(nameField, true);
          nameField.focus();
          setMessage(nameField.validationMessage);
        }
        return;
      }
      if (time) {
        const waveName = time.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
        if (!waveName) return;
        const ask = startAsk(waveName);
        markStart(form, ask, true);
        setMessage(ask);
        return;
      }
      if (measure) {
        const waveName = measure.closest('fieldset')?.querySelector<HTMLInputElement>('[data-name-label="Wave name"]')?.value.trim() ?? '';
        if (!waveName) return;
        const unit = measure.id.startsWith('distance-') ? 'metres' : 'laps';
        const ask = measureAsk(waveName, measure.value.trim(), unit);
        markMeasure(form, ask, true);
        setMessage(ask);
        return;
      }
      if (!unfinishedDate) return;
      const ask = dateAsk();
      markDate(form, ask, true);
      setMessage(ask);
    }}>
      <p className={styles.lead}>
        Set up the race day one step at a time. This browser keeps the draft until you create the event.
      </p>
      <SetupSteps current={step} />
      <div id="setup-step">
        {step === 1 && (
          <fieldset className={`${styles.day} stack`} disabled={locked}>
            <legend>Race day</legend>
            {clubs.length === 1
              ? <p className={styles.club}>{clubs[0].name}</p>
              : <>
                <label htmlFor="organization">Club</label>
                <select id="organization" name="organization" autoComplete="organization" aria-invalid="false" value={organization} onChange={(event) => { setOrganization(event.target.value); syncClub(event.currentTarget); }}>
                  <option value="">Choose a club</option>
                  {clubs.map(({ id, name: clubName }) => <option key={id} value={id}>{clubName}</option>)}
                </select>
              </>}
            <label htmlFor="event-name">Event name</label>
            <input id="event-name" name="name" autoComplete="off" required data-name-label="Event name" aria-invalid="false" value={name} onChange={(event) => { setName(event.target.value); syncName(event.currentTarget); }} onInvalid={(event) => reportName(event.currentTarget)} />
            <label htmlFor="event-date">Event date</label>
            <input id="event-date" name="date" type="date" aria-invalid="false" value={date} onChange={(event) => { setDate(event.target.value); syncEarly(event.currentTarget.form); }} />
            <label htmlFor="event-venue">Venue</label>
            <input id="event-venue" name="venue" autoComplete="off" required data-name-label="Venue" aria-invalid="false" value={venue} onChange={(event) => { setVenue(event.target.value); syncName(event.currentTarget); }} onInvalid={(event) => reportName(event.currentTarget)} />
            <label htmlFor="discipline">Discipline</label>
            <select id="discipline" name="discipline" value={discipline} onChange={(event) => setDiscipline(event.target.value)}>
              <option value="criterium">Criterium</option>
              <option value="road">Road race</option>
            </select>
            <label htmlFor="event-timezone">Time zone</label>
            <select id="event-timezone" name="timezone" required value={timezone} onChange={(event) => { setTimezone(event.target.value); syncEarly(event.currentTarget.form); }}>
              {timeZones.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </fieldset>
        )}
        {step === 2 && (
          <fieldset className={`${styles.waves} stack`} disabled={locked}>
            <legend>Start waves</legend>
            <p id="wave-help" className={styles.hint}>
              Each start <HelpTerm entry={glossary.wave}>wave</HelpTerm> needs a name, a start time, {road ? 'the distance in metres' : 'the number of laps'}, and at least one <HelpTerm entry={glossary.category}>category</HelpTerm>.
            </p>
            <button type="button" className="secondary" onClick={() => setFields(road ? standardRoad() : standardCrit())}>
              {road ? 'Use a standard road day' : 'Use a standard crit day'}
            </button>
            <p className={styles.hint}>This replaces the waves on this step. Change the times, distances, and categories after.</p>
            {fields.map((field, index) => (
              <fieldset key={index} className={`${styles.wave} stack`} aria-describedby="wave-help">
                <legend>Start wave {index + 1}</legend>
                <label htmlFor={`name-${index}`}>Wave name</label>
                <input id={`name-${index}`} required data-name-label="Wave name" aria-invalid="false" value={field.name} onChange={(event) => { changeWave(index, { name: event.target.value }); syncName(event.currentTarget); }} onInvalid={(event) => reportName(event.currentTarget)} />
                <label htmlFor={`start-${index}`}>Start time</label>
                <input id={`start-${index}`} type="time" step={60} aria-invalid="false" value={field.start}
                  onChange={(event) => {
                    changeWave(index, { start: event.target.value.slice(0, 5) });
                    syncStart(event.currentTarget);
                  }} />
                {road
                  ? <>
                    <label htmlFor={`distance-${index}`}>Distance in metres</label>
                    <input id={`distance-${index}`} type="number" step="any" inputMode="numeric" aria-invalid="false" value={field.distance}
                      onChange={(event) => { changeWave(index, { distance: event.target.value }); syncMeasure(event.currentTarget); }} />
                  </>
                  : <>
                    <label htmlFor={`laps-${index}`}>Laps</label>
                    <input id={`laps-${index}`} type="number" step="any" inputMode="numeric" aria-invalid="false" value={field.laps}
                      onChange={(event) => { changeWave(index, { laps: event.target.value }); syncMeasure(event.currentTarget); }} />
                  </>}
                {field.categories.map((category, place) => (
                  <div className="stack" key={place}>
                    <label htmlFor={`category-${index}-${place}`}>{place === 0 ? 'Category' : `Category ${place + 1}`}</label>
                    <input id={`category-${index}-${place}`} required={place === 0} data-name-label="Category name" aria-invalid="false" value={category.name}
                      onChange={(event) => { changeCategory(index, place, { name: event.target.value }); syncName(event.currentTarget); }} onInvalid={(event) => reportName(event.currentTarget)} />
                    {place > 0 && <button type="button" className="secondary"
                      onClick={() => changeWave(index, { categories: field.categories.filter((_item, spot) => spot !== place) })}>
                      Remove category {place + 1}
                    </button>}
                  </div>
                ))}
                <button type="button" className="secondary"
                  onClick={() => changeWave(index, { categories: [...field.categories, blankCategory()] })}>Add a category</button>
                {fields.length > 1 && <button type="button" className="secondary"
                  onClick={() => setFields((current) => current.filter((_wave, position) => position !== index))}>
                  Remove start wave {index + 1}
                </button>}
              </fieldset>
            ))}
            <button type="button" className="secondary" onClick={() => setFields((current) => [...current, blankWave()])}>Add a start wave</button>
            <details className={styles.sheet}>
              <summary className={styles.summary}><span>Load waves from a spreadsheet</span></summary>
              <div className="stack">
                <label htmlFor="field-csv">Spreadsheet file</label>
                <input id="field-csv" type="file" accept=".csv,text/csv" aria-describedby="csv-format" onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void loadFields(file);
                }} />
                <p id="csv-format" className={styles.hint}>Headings, in order: {headings.join(', ')}. Separate categories with |. Loading a file replaces the waves below.</p>
              </div>
            </details>
          </fieldset>
        )}
        {step === 3 && (
          <fieldset className={`${styles.waves} stack`} disabled={locked}>
            <legend>Bib numbers</legend>
            <p className={styles.hint}>Give each category a first and last bib. These numbers stay in this browser. The event does not store them.</p>
            <button type="button" className="secondary" onClick={() => setFields((current) => numberCategories(current))}>Number the categories</button>
            {fields.map((field, index) => (
              <fieldset key={index} className={`${styles.wave} stack`}>
                <legend>{field.name.trim() || `Start wave ${index + 1}`}</legend>
                {field.categories.map((category, place) => {
                  const label = category.name.trim() || `category ${place + 1}`;
                  return (
                    <div className="stack" key={place}>
                      <label htmlFor={`bib-start-${index}-${place}`}>First bib for {label}</label>
                      <input id={`bib-start-${index}-${place}`} inputMode="numeric" value={category.bibStart}
                        onChange={(event) => changeCategory(index, place, { bibStart: event.target.value })} />
                      <label htmlFor={`bib-end-${index}-${place}`}>Last bib for {label}</label>
                      <input id={`bib-end-${index}-${place}`} inputMode="numeric" value={category.bibEnd}
                        onChange={(event) => changeCategory(index, place, { bibEnd: event.target.value })} />
                    </div>
                  );
                })}
              </fieldset>
            ))}
          </fieldset>
        )}
        {step === 4 && (
          <section className={styles.plainSummary} aria-labelledby="review-heading">
            <h2 id="review-heading" tabIndex={-1}>Review</h2>
            <p>{reviewCopy({ name, date, venue, discipline, timezone }, fields)}</p>
          </section>
        )}
      </div>
      <div className={styles.actions}>
        {step > 1 && <button type="button" className="secondary" enterKeyHint="previous" disabled={locked} onClick={() => setStep((current) => (current > 1 ? (current - 1) as Step : current))}>Back</button>}
        {step < 4
          ? <button type="submit" enterKeyHint="next" disabled={locked}>Next</button>
          : <button type="submit" enterKeyHint="done" disabled={saving || reading}>{saving ? 'Creating…' : pending ? 'Retry event creation' : 'Create event'}</button>}
      </div>
      <p id="setup-status" role="status">{reading ? 'Reading the spreadsheet…' : message}</p>
      <p><Link href="/admin/events/visibility">Manage event visibility</Link></p>
    </form>
  );
}
