/**
 * Plain-English help for the staff screens that exist today.
 * Staff pages import this file for the glossary and the help section.
 * Create an event walks through the race day, the waves, bib numbers, and a review.
 */

export type GlossaryEntry = {
  /** Spoken name, such as "Bib number". */
  term: string;
  /** One sentence for a tooltip. */
  short: string;
  /** A few sentences for a "Learn more" drawer. */
  more: string;
};

export type FieldHelp = {
  label: string;
  hint: string;
};

export type PageHelp = {
  path: string;
  title: string;
  /** One sentence at the top of the page. */
  goal: string;
  why: string;
  example: string;
  /** What the help panel says this page does. */
  does: string;
  /** Three jobs a person can do from this page. */
  tasks: readonly [string, string, string];
  mistakes: readonly string[];
  /** What to do when the page has nothing to show. */
  empty: string;
};

/** Race words a first-time volunteer meets on these screens. */
export const glossary = {
  category: {
    term: 'Category',
    short: 'A group of riders who compete against each other, like Women 35-44 or Cat 4.',
    more: 'Riders in one category are placed against each other. A start wave can include more than one category. On the public results page, you pick one category at a time.',
  },
  wave: {
    term: 'Wave',
    short: 'A group that starts at the same moment. One wave can hold several categories.',
    more: 'Every rider in a wave shares one start. Their finish time is how long they took after that start. On Create an event, each block is one wave. The heading on that screen still says Field.',
  },
  bib: {
    term: 'Bib number',
    short: 'The number pinned to a rider\'s jersey. It identifies them in the start list and results.',
    more: 'A bib belongs to one rider for the event. Two riders cannot share a bib. The timing console records the bib you see at the finish.',
  },
  dnf: {
    term: 'DNF',
    short: 'Did not finish.',
    more: 'Use DNF when a rider started and did not finish. Approving a wave records DNF for a rider who has no finish and no other ruling. You can give that rider a different ruling before you approve.',
  },
  dns: {
    term: 'DNS',
    short: 'Did not start.',
    more: 'Use DNS when a rider was entered and did not start. DNS is not the same as DNF.',
  },
} as const satisfies Record<string, GlossaryEntry>;

export const pages = {
  createEvent: {
    path: '/admin/events/new',
    title: 'Create an event',
    goal: 'Name the race day, then add each start wave.',
    why: 'The start time you enter is the clock every rider in that wave is timed from.',
    example: 'One wave named Masters, start 18:00, with categories Masters 40+ and Masters 50+ in their own boxes.',
    does: 'This page walks through the race day, the start waves, bib numbers, and a review. Creating the event does not add riders. Bib numbers stay in this browser.',
    tasks: [
      'Fill in the race day: name, date, venue, discipline, and time zone. Then go to the next step.',
      'Add one wave for each start, or use a standard day. A criterium needs laps. A road race needs a distance.',
      'Read the review, then create the event. Import riders on the next screen.',
    ],
    mistakes: [
      'A criterium wave with no laps will not save. A road wave with no distance will not save.',
      'Each category has its own box. Add a category for the next name. The spreadsheet still separates categories with |.',
      'A category name that is only spaces will not save. Type the name, such as Women.',
      'The same category name stays on the wave step. Open and open count as one name.',
      'After you fill a blank name, the page asks for the next blank name.',
      'Pick the time zone by its name, such as Pacific.',
      'Loading a spreadsheet replaces every wave on this step, including ones you typed.',
      'A start written as 9:00 is shown as 09:00. A time that is not a 24-hour clock, such as 9:00 AM, stays out and the page names the row.',
      'A start the local clock skips stays on the wave step. Choose another time.',
      'A laps or distance written as 12.0 is shown as 12. A value that is not a whole number stays on the wave step.',
      'A laps or distance of 0 stays on the wave step.',
      'A blank laps or distance stays on the wave step.',
      'An unfinished laps or distance stays on the wave step.',
      'A blank start time stays on the wave step.',
      'An unfinished start time stays on the wave step.',
      'A blank event date stays on the race day step.',
      'An unfinished event date stays on the race day step.',
      'A blank club stays on the race day step.',
      'A start before this page can store stays on the race day step. Choose a later date or time.',
      'Bib numbers stay in this browser until you create the event. The event does not keep them.',
      'If the save does not confirm, choose Retry. Reloading this page still checks the same event.',
      'If your clubs do not load after a failed save, choose Retry. That still checks the same event.',
      'If this browser cannot keep the draft after a failed save, choose Retry. Stay on this page until the event is created.',
      'If your clubs do not load and this browser cannot keep the draft, choose Retry. Stay on this page until the event is created.',
    ],
    empty: 'You are not assigned to create events for a club. Ask a club admin to add you, then reload this page.',
    fields: {
      organization: {
        label: 'Organization',
        hint: 'The club this race belongs to. You only see clubs you can set up.',
      },
      name: {
        label: 'Event name',
        hint: 'The name riders and staff will see. Example: Tuesday night crit.',
      },
      date: {
        label: 'Event date',
        hint: 'The day the waves start, in the venue\'s local date.',
      },
      venue: {
        label: 'Venue',
        hint: 'Where the race happens. Example: Hellyer Park.',
      },
      timezone: {
        label: 'Time zone',
        hint: 'Pick a name such as Pacific.',
      },
      discipline: {
        label: 'Discipline',
        hint: 'Criterium or road. This is the kind of race, not a category.',
      },
      waveName: {
        label: 'Wave name',
        hint: 'A short name for this start. Example: Masters.',
      },
      start: {
        label: 'Start time',
        hint: 'Local time, 24-hour, such as 18:00. This is when this wave starts.',
      },
      laps: {
        label: 'Laps',
        hint: 'A criterium asks for laps.',
      },
      distance: {
        label: 'Distance in metres',
        hint: 'A road race asks for a distance.',
      },
      categories: {
        label: 'Categories',
        hint: 'Each name has its own box.',
      },
      spreadsheet: {
        label: 'Spreadsheet file',
        hint: 'Headings, in order: Wave, Start, Laps, Distance metres, Categories. Separate categories with |. Loading a file replaces the waves on the page.',
      },
    },
    errors: {
      lapsOrDistance: 'A criterium wave needs laps. A road wave needs a distance in metres.',
      csvHeadings: 'Use these headings, in order: Wave, Start, Laps, Distance metres, Categories. Include at least one wave.',
      csvRow: 'This row needs five columns, in the same order as the headings.',
      saveUnconfirmed: 'The save did not confirm. Press Retry event creation. It sends the same event again.',
      notAssigned: 'You are not assigned to create events for a club. Ask a club admin to add you.',
    },
  },
  importRiders: {
    path: '/admin/import',
    title: 'Import riders',
    goal: 'Check the start list before anyone is saved.',
    why: 'A bad bib or a missing category is easier to fix in the file than on race day.',
    example: 'A BikeReg export. The page reads name, team, category, bib, licence number, and birth year. It ignores contact details.',
    does: 'This page reads a registration spreadsheet, shows problems, and saves the riders only after you accept a clean list.',
    tasks: [
      'Choose the registration file.',
      'Read each flagged row and fix the file, then load it again.',
      'Pick the event and save. Nothing is stored until that save.',
    ],
    mistakes: [
      'A row with no category is left out of a clean save until you type one.',
      'Two rows with the same bib collide. Give one rider a different bib.',
      'A bib must be a whole number above 0. "12A" will not import.',
    ],
    empty: 'Sign in to import riders. If you are signed in and no event is listed, create the event first.',
  },
  visibility: {
    path: '/admin/events/visibility',
    title: 'Event visibility',
    goal: 'Choose who can find this event, and when results go on the public page.',
    why: 'A public event can be found in search. A private event stays with staff.',
    example: 'Leave the event private while you import riders. Make it public when the page is ready.',
    does: 'This page sets public or private for the whole event, and releases a frozen result as provisional.',
    tasks: [
      'Choose Public or Private, and whether the event page is published.',
      'Save visibility. The choice covers every wave.',
      'After a wave is frozen, release that result. The page asks you to confirm. Withdraw results takes it off the public page.',
    ],
    mistakes: [
      'There is no frozen result to release until wave review has frozen the wave.',
      'A newer freeze stays private until you release it. The older public result stays up until then.',
      'Drafts and private events stay out of search.',
    ],
    empty: 'No frozen results yet. Freeze the wave in wave review, then come back here to release them.',
  },
  series: {
    path: '/admin/events/series',
    title: 'Series',
    goal: 'Group events into a series and set the points riders earn.',
    why: 'The public standings add up these points from released results.',
    example: 'Give 20, 17 and 15 points for the first three places, and count the final twice.',
    does: 'This page sets a series\' name, points, tie-break rules and events. Saving updates the public standings at once.',
    tasks: [
      'Enter the points for each place, starting with 1st, and choose how to break ties.',
      'Choose the events, and a multiplier for any that count more than once.',
      'Save the series, then check the public standings.',
    ],
    mistakes: [
      'Use the same category name at every event. Women 3 and W3 count as two categories.',
      'Give every rider a licence number at import. Without one, a rider\'s points are split between events.',
      'Only results you have released count. Release them under Event visibility.',
    ],
    empty: 'You need event owner or club admin access to set up a series.',
  },
  startWave: {
    path: '/start',
    title: 'Start a wave',
    goal: 'Record the moment your wave starts.',
    why: 'Gun time is that moment. Every rider\'s result in the wave is counted from it.',
    example: 'You are the starter for Masters. You select that wave and press Record gun time as they start.',
    does: 'This page saves the gun time for a wave you are assigned to start. It does not record finishers.',
    tasks: [
      'Select the wave. Check the event name, wave name, and date under the list.',
      'Press Record gun time when the wave starts.',
      'If the save does not confirm, press Retry saving gun time. It sends the same time again.',
    ],
    mistakes: [
      'The list shows only waves assigned to you as starter. The right wave may be missing because of the assignment, not because it was not created.',
      'A wave that already has a gun time cannot be started again from this button.',
    ],
    empty: 'No waves are assigned to you as starter. Ask the chief official to assign you, then reload this page.',
  },
  timing: {
    path: '/time',
    title: 'Timing console',
    goal: 'Record each finisher by the bib you see.',
    why: 'The bib is how this rider is matched to the start list and the results.',
    example: 'A rider finishes wearing 142. You record 142, then the next rider.',
    does: 'This page records finish crossings for the wave open on this phone. It does not start the wave.',
    tasks: [
      'Open the wave you are timing.',
      'Record the bib of each rider as they finish.',
      'Press Unknown rider when you cannot read the bib. Wave review can correct that crossing to a bib already on the wave.',
    ],
    mistakes: [
      'A wrong bib is a different rider. Check the number before you record the next one.',
      'Ending the wave is separate from recording a bib. Do not end the wave to record a rider.',
    ],
    empty: 'You have no open timing assignments. This page records bibs only for a wave assigned to you.',
  },
  waveReview: {
    path: '/time/[raceId]/review',
    title: 'Wave review',
    goal: 'Check this wave before you approve it.',
    why: 'Approval freezes the results people will see. A rider with no finish and no ruling is recorded as DNF.',
    example: 'Three riders have no finish. You mark two DNS, leave one as DNF, then approve.',
    does: 'This page opens with a plain summary of the wave, then the results to approve. Corrections and rulings are under Fix something, and device checks are under More checks. Approving freezes that result.',
    tasks: [
      'Check the gun time. A wrong start changes every time in the wave.',
      'Give a ruling to any rider who should not stay DNF.',
      'Approve the wave when the order and the rulings are right.',
    ],
    mistakes: [
      'Approving records DNF for each rider with no finish and no ruling. Change those riders first if DNF is wrong.',
      'A ruling you already made is kept. A later approval does not replace it.',
      'Releasing the result on the public page is a separate step, under Event visibility. An official signs it off after that.',
    ],
    empty: 'This wave did not open. Check that you are assigned to the event, then try again.',
  },
  publicResults: {
    path: '/e/[eventId]/[waveId]',
    title: 'Public results',
    goal: 'Show one category\'s finish order for this wave.',
    why: 'A rider\'s time is how long they took after this wave\'s gun time, not after another wave.',
    example: 'Pick Women 35-44, then search a name or a bib inside that category.',
    does: 'This page is what riders see. It lists one category at a time. Placings can change until the page says Official results.',
    tasks: [
      'Pick the category.',
      'Search by rider name, team, or bib.',
      'Read the time, or the status word when there is no time (such as DNF).',
    ],
    mistakes: [
      'The search looks only in the category you picked. A rider in another category will look missing.',
      'A private event, or a result you have not released, shows no finish order here.',
    ],
    empty: 'Results will appear here when they are released. If a search matches nobody, try another category or clear the search.',
  },
} as const satisfies Record<string, PageHelp & Record<string, unknown>>;

/**
 * Jobs for Guide me, in the order a volunteer does the work.
 * The guide stays closed until asked. Turn the guide off hides the invitation.
 */
export const tour = [
  { title: 'Sign in', body: 'Use the email code. The tools stay hidden until you are signed in.' },
  { title: 'Create the event', body: 'Name the race day and add one wave for each start. Categories that start together go on the same wave. Then review the day and create the event.' },
  { title: 'Import riders', body: 'Load the registration file. Fix every flagged row before you save.' },
  { title: 'Set who can see it', body: 'Leave the event private until the public page is ready.' },
  { title: 'Record the gun time', body: 'On race day, the starter records the moment the wave starts.' },
  { title: 'Record finishers', body: 'At the finish, record each bib as the rider crosses.' },
  { title: 'Review, then release', body: 'Approve the wave in wave review. Release the result from Event visibility if riders should see it.' },
] as const;
