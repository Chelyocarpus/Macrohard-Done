import { ExternalLink } from 'lucide-react';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { APP_VERSION, BUILD_DATE, CHANGELOG_URL, REPO_URL } from '../utils/appInfo.ts';
import { formatFullDate } from '../utils/dateUtils.ts';

const LINK_CLASS = 'inline-flex items-center gap-1.5 text-sm text-accent underline';

function ExternalLinkItem({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      {children}
      <ExternalLink size={14} aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/** Settings > About: the version, when it was built, "What's new", and links to the release notes and the source */
export function AboutSection() {
  const prefs = useDateTimePrefs();

  return (
    <div className="rounded-xl border border-line px-4 py-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted">Version</dt>
        <dd className="font-medium text-ink">{APP_VERSION}</dd>
        <dt className="text-muted">Built</dt>
        <dd className="font-medium text-ink">{formatFullDate(BUILD_DATE, prefs)}</dd>
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <button type="button" onClick={() => useUiStore.getState().openWhatsNew({ kind: 'history' })} className="text-sm text-accent underline">
          What's new
        </button>
        <ExternalLinkItem href={CHANGELOG_URL}>What changed in each version</ExternalLinkItem>
        <ExternalLinkItem href={REPO_URL}>Source code on GitHub</ExternalLinkItem>
      </div>
    </div>
  );
}
