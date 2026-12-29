import type { CardItem, ItemDetail } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, sized } from '../../lib/api.js';
import { useItem } from '../../lib/queries.js';
import { Empty } from '../../shell/Shell.js';
import { Button, ButtonLink } from '../../ui/Button.js';
import { adminKeys, Laden } from './gemeinsam.js';
import ZuordnenDialog from './ZuordnenDialog.js';

export default function Offen() {
  const client = useQueryClient();
  const open = useQuery({
    queryKey: adminKeys.unmatched,
    queryFn: () =>
      api.get<{ items: CardItem[]; total: number }>('/admin/unmatched'),
    staleTime: 0,
  });
  const [target, setTarget] = useState<CardItem | null>(null);

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Nicht erkannt</h2>
      </header>
      {!open.data ? (
        <Laden error={open.error} retry={open.refetch} />
      ) : open.data.items.length === 0 ? (
        <Empty
          icon="check"
          title="Alles zugeordnet"
          action={
            <ButtonLink to="/verwaltung/mediathek">Zur Mediathek</ButtonLink>
          }
        >
          Taucht ein Titel auf, den kein Dienst erkennt, kannst du ihn hier von
          Hand zuordnen.
        </Empty>
      ) : (
        <>
          <p className="verwaltung-leise verwaltung-vorwort">
            Bei diesen Titeln war sich kein Dienst sicher. Such den richtigen
            aus, dann kommen Plakat und Beschreibung dazu.
          </p>
          <ul className="verwaltung-zeilen">
            {open.data.items.map((item, index) => (
              <Zeile
                key={item.id}
                item={item}
                index={index}
                onMatch={() => {
                  setTarget(item);
                }}
              />
            ))}
          </ul>
        </>
      )}
      <ZuordnenDialog
        item={target}
        onClose={() => {
          setTarget(null);
        }}
        onDone={() => {
          void client.invalidateQueries({ queryKey: adminKeys.unmatched });
        }}
      />
    </>
  );
}

/** Der Dateiname steht nur in den Einzelheiten eines Titels. */
const fileName = (detail: ItemDetail | undefined) =>
  detail?.files[0]?.path?.split(/[\\/]/).at(-1);

function Zeile({
  item,
  index,
  onMatch,
}: {
  item: CardItem;
  index: number;
  onMatch: () => void;
}) {
  const { data: detail } = useItem(item.id);
  const image = item.images.poster ?? item.images.thumb ?? item.images.backdrop;
  return (
    <li
      className="verwaltung-zeile verwaltung-offen taucht-auf"
      style={{ '--i': Math.min(index, 10) }}
    >
      <span
        className="verwaltung-plakat"
        style={{ background: item.colors[1] ?? 'var(--saal-hell)' }}
      >
        {image && <img src={sized(image.url, 120)} alt="" loading="lazy" />}
      </span>
      <div className="verwaltung-zeile-text">
        <h3>{item.title}</h3>
        <p>
          {item.type === 'series' ? 'Serie' : 'Film'}
          {item.year !== undefined && ` · ${String(item.year)}`}
        </p>
        <p className="verwaltung-pfad">{fileName(detail)}</p>
      </div>
      <div className="verwaltung-zeile-knoepfe">
        <Button icon="search" onClick={onMatch}>
          Zuordnen
        </Button>
        <ButtonLink to={`/verwaltung/titel/${item.id}`} kind="plain">
          Selbst ausfüllen
        </ButtonLink>
      </div>
    </li>
  );
}
