# WorkTrace Design Context

WorkTrace is product UI. Design serves speed, trust, and repeated use. Essentials gives anyone a quiet daily task list. Developer adds the context needed to reconcile repositories, activity, and reports.

## Design Register

- **Register:** product
- **Scene:** A person opens WorkTrace to see what needs doing next. A developer or team lead can choose deeper tools to review code activity and prepare updates.
- **Design goal:** reduce cognitive drag. The interface should make the next useful action visible without making the user feel watched or managed.

## Current Visual Direction

WorkTrace uses a Cursor-inspired desktop workspace: dark charcoal surfaces, neutral selections, crisp Inter typography, flat panels, and compact lucide icons. The workspace should feel cohesive and quiet, with emphasis coming from hierarchy and spacing. Blue and cyan are not decorative accents.

The UI should feel:

- Focused
- Local-first
- Trustworthy
- Dense but breathable
- Fast to scan
- Calm under deadline

It should not feel:

- Like a marketing landing page
- Like surveillance software
- Like a generic SaaS template
- Like a dashboard made only to display impressive numbers

## Color Strategy

Use a restrained product palette. Accent color should clarify hierarchy, current state, or action priority.

Current palette direction:

- App background: neutral charcoal, `--wt-bg: oklch(0.205 0.004 265)`.
- Shell: darker charcoal, `--wt-shell: oklch(0.175 0.004 265)`.
- Panels: solid, subtly raised charcoal, `--wt-surface: oklch(0.225 0.004 265)`.
- Text: near-white primary, clear gray secondary, and subdued metadata.
- Primary actions: light neutral fills with dark text.
- Selection: neutral gray, with no colored side stripe.
- Success, warning, and error: restrained green, amber, and red for meaningful states.
- Light and system preferences retain the same hierarchy through shared tokens.

Use the `--wt-*` tokens for new UI. Legacy blue/cyan utility families resolve to neutral colors for consistency while feature components migrate. Avoid hardcoded navy backgrounds, saturated inactive states, ornamental gradients, and panel shadows. Popovers and dialogs may use the shared popover shadow.

## Typography

Use the locally bundled Inter Variable family with system fallbacks. Do not fetch fonts at runtime. Use 400 for body copy, 500 for controls, and 600 for headings. Body text is 13px; desktop navigation is 12px; page headings are 22px. Keep metadata subordinate without making primary labels tiny.

Guidelines:

- Keep body and UI labels compact.
- Use font weight and spacing before using large type.
- Reserve `text-3xl` or larger for page-level metrics and rare dashboard summaries.
- Use tabular numbers for counters, dates, durations, and report metrics where alignment matters.
- Cap prose line length around 65 to 75 characters in reports, guide content, notes, and empty states.
- Avoid display fonts, gradient text, and overly dramatic heading treatments.

## Layout

WorkTrace is a desktop-first operational tool. Layout should optimize scanning and repeated workflows.

Core patterns:

- Connected desktop shell with a 40px title bar, central command search, grouped collapsible navigation, route toolbar, and a slim factual status bar.
- Essentials navigation starts with Today and Tasks; Work journal and Reports appear only when enabled. Focus appears inline when enabled.
- Developer navigation follows Today, Tasks, Activity, Repositories, Reports, and Insights. Weekly planning lives under Tasks; the journal lives under Activity. Keep Help and Settings at the bottom.
- First run offers Essentials and Developer without requesting identity or repository details. A task needs only a title; date, priority, and notes are progressively disclosed.
- Ctrl+K opens command search; Ctrl+B toggles navigation; Ctrl+F focuses local search on repositories and weekly planning.
- Below 900px, navigation becomes a dismissible drawer.
- Route-level pages own their primary workflow.
- Route headers should use the shared restrained page-header pattern. Avoid one-off radial-gradient hero panels for ordinary app routes.
- Panels are for grouped tools, summaries, forms, and bounded repeated items.
- Tables and dense lists are acceptable when the user is comparing records.
- Important actions should sit near the data they affect.

Layout rules:

- Avoid nested cards.
- Avoid making every section a floating card.
- Use full-width page bands or direct layouts when framing is unnecessary.
- Keep fixed-format UI stable with explicit dimensions or responsive constraints.
- Prefer predictable grids over decorative composition.
- Empty states should offer the next action, not just state that data is missing.

## Components

Shared components should maintain one vocabulary across the app.

Buttons:

- Primary for committing meaningful user intent, using a neutral high-contrast fill.
- Secondary for common local actions.
- Ghost for navigation, inline utilities, and low-risk actions.
- Icon buttons should use lucide icons and include accessible labels or visible context.
- Loading and disabled states must remain visually distinct.
- Buttons should use specific transition properties and a subtle `active:scale-[0.96]` press state unless the control is disabled.

Panels:

- Use panels to group related operational controls or summaries.
- Keep panel radius at or below the existing visual language unless a component has a specific reason.
- Avoid decorative blur as the main design idea. Use opacity and border contrast with restraint.
- Prefer shared panel and modal shell primitives before creating custom shadow, border, or backdrop treatments.

Forms:

- Labels should be plain and direct.
- Validation should be inline where possible.
- Destructive actions need clear copy and a deliberate confirmation path.
- Avoid modals as the first answer when inline expansion or a side panel would work.
- Inline forms and dismissible form surfaces should have an obvious close/cancel affordance and should close on `Escape`.

Navigation:

- Keep routes predictable: Today, Dashboard, Projects, Activity, Backup, Manual Log, Weekly Plan, Reports, Guide, Settings.
- Preserve command palette behavior for power users.
- Current page state should be obvious in the side nav.

Data Visuals:

- Use charts to answer a specific question.
- Do not show metrics for decoration.
- Keep legends, labels, and units close to the data.
- Use semantic color consistently across charts and panels.

## Motion

Motion should convey state and reduce uncertainty.

- Use 150 to 250 ms transitions for hover, active, reveal, and save feedback.
- Animate opacity, transform, and color, not layout dimensions.
- Avoid `transition-all`; specify the properties that actually change.
- No page-load choreography.
- No bounce or elastic easing.
- Prefer subtle ease-out motion for command palette, popovers, toasts, and inline reveals.

## Copy

Copy should sound like a useful teammate, not a compliance system.

Use:

- "Sync activity"
- "Prepare report"
- "Add manual log"
- "Start focus"
- "Import settings"
- "No work captured yet. Add a log or sync a repository."

Avoid:

- Surveillance framing
- Overly cheerful productivity language
- Restating headings in paragraph form
- Long instructional copy inside dense tool surfaces
- Em dashes

## Accessibility

- Maintain visible focus rings for keyboard use.
- `Escape` should dismiss open modals, command palettes, dropdowns, date pickers, and inline form panels without changing unrelated page state.
- Keep text contrast strong on dark panels.
- Ensure icon-only controls have labels.
- Do not rely on color alone for status.
- Make toast and speech announcements useful but not noisy.
- Keep hit targets large enough for desktop pointer use.

## Anti-Patterns

Do not introduce:

- Gradient text
- Side-stripe accent borders
- Nested cards
- Generic hero sections
- Identical icon-card grids
- Decorative glassmorphism
- Large glowing decoration-only blobs
- Heavy saturated inactive states
- Modals for every edit
- Metrics that do not inform a decision

## Quality Bar

A new screen is ready when:

- The primary user job is obvious in five seconds.
- Empty, loading, error, and success states are handled.
- The same action has the same visual treatment as elsewhere.
- Text fits across expected desktop and constrained widths.
- Keyboard focus is visible.
- The screen works in the Tauri app, not only browser-only Vite mode.
