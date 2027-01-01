import type { ApiNotice } from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { date, episodeLabel, plural } from '../lib/format.js';
import { keys, useNotices } from '../lib/queries.js';
import { Link } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { Button } from '../ui/Button.js';
import { toastError } from '../ui/toast.js';
import './neues.css';

const SHOWN = 6;

export default function Neues() {
  const client = useQueryClient();
  const { data, error, refetch } = useNotices();
  /** Was beim Öffnen ungelesen war, bleibt hier so markiert. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

  const reload = () => client.invalidateQueries({ queryKey: keys.notices });

  useEffect(() => {
    if (!data?.unread) return;
    const ids = data.items.filter((n) => n.unread).map((n) => n.series.id);
    setFresh((before) => new Set([...before, ...ids]));
    api.post('/notices/read').then(reload).catch(toastError);
  });

  const dismiss = (path: string) => {
    api.delete(path).then(reload).catch(toastError);
  };

  return (
    <Page
      title="Neue Folgen"
      lead="Aus Serien, die du schaust oder auf der Merkliste hast."
      actions={
        data?.items.length ? (
          <Button
            onClick={() => {
              dismiss('/notices');
            }}
          >
            Alle wegräumen
          </Button>
        ) : undefined
      }
    >
      {error && !data ? (
        <Empty
          icon="refresh"
          title="Kein Bild"
          action={<Button onClick={() => void refetch()}>Noch einmal</Button>}
        >
          {error.message}
        </Empty>
      ) : data?.items.length === 0 ? (
        <Empty icon="bell" title="Nichts Neues">
          Kommt eine neue Folge dazu, steht sie hier.
        </Empty>
      ) : (
        <ul className="neues">
          {data?.items.map((notice) => (
            <Notice
              key={notice.series.id}
              notice={notice}
              fresh={notice.unread || fresh.has(notice.series.id)}
              onDismiss={() => {
                dismiss(`/notices/${notice.series.id}`);
              }}
            />
          ))}
        </ul>
      )}
    </Page>
  );
}

function Notice({
  notice,
  fresh,
  onDismiss,
}: {
  notice: ApiNotice;
  fresh: boolean;
  onDismiss: () => void;
}) {
  const { series, episodes } = notice;
  const rest = episodes.length - SHOWN;
  return (
    <li data-neu={fresh ? '' : undefined}>
      <div>
        <h2>
          <Link to={`/titel/${series.id}`}>{series.title}</Link>
          {fresh && <span className="neues-marke">Neu</span>}
        </h2>
        <p>
          {plural(episodes.length, 'neue Folge', 'neue Folgen')} ·{' '}
          {date(notice.createdAt)}
        </p>
        <ul>
          {episodes.slice(0, SHOWN).map((episode) => (
            <li key={episode.id}>
              <Link to={`/titel/${episode.id}`}>
                {[episodeLabel(episode), episode.title]
                  .filter(Boolean)
                  .join(' · ')}
              </Link>
            </li>
          ))}
        </ul>
        {rest > 0 && <p>und {String(rest)} weitere</p>}
      </div>
      <Button size="small" onClick={onDismiss}>
        Wegräumen
      </Button>
    </li>
  );
}
