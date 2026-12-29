import type { ItemDetail, ServerEvent, WallItem } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { api } from '../../lib/api.js';
import { keys, useAdminStatus, useWall } from '../../lib/queries.js';
import { useServerEvent } from '../../lib/session.js';
import { Lichtspur } from '../../ui/Lichtspur.js';
import { adminKeys } from './gemeinsam.js';

/** Hält Zustand und Listen aktuell, solange eingelesen und gemessen wird. */
export function useLiveStatus(
  onAnalysis?: (itemId: string | undefined) => void,
): void {
  const client = useQueryClient();
  const listener = useCallback(
    (event: ServerEvent) => {
      if (
        event.type !== 'scan' &&
        event.type !== 'analysis' &&
        event.type !== 'playing'
      )
        return;
      void client.invalidateQueries({ queryKey: keys.adminStatus });
      if (event.type === 'scan' && !event.running) {
        void client.invalidateQueries({ queryKey: adminKeys.libraries });
        void client.invalidateQueries({ queryKey: adminKeys.unmatched });
      }
      if (event.type === 'analysis') {
        onAnalysis?.(event.finished ? undefined : event.itemId);
        if (event.finished)
          void client.invalidateQueries({ queryKey: keys.wall });
      }
    },
    [client, onAnalysis],
  );
  useServerEvent(listener);
}

const PRODUCTS = ['Lichtspur und Szenenbilder', 'Zitate', 'Serienvorspänne'];

/**
 * Was der Server im Hintergrund tut. Die Lichtspur besteht aus den Spuren der
 * schon gemessenen Filme und wächst mit jeder weiteren Datei.
 */
export default function Einlesen() {
  const { data: status } = useAdminStatus();
  const [itemId, setItemId] = useState<string>();
  useLiveStatus(setItemId);
  const wall = useWall();
  const running = status?.analysis.running ?? false;
  const { data: item } = useQuery({
    queryKey: keys.item(itemId ?? ''),
    enabled: running && itemId !== undefined,
    queryFn: () => api.get<ItemDetail>(`/items/${itemId ?? ''}`),
  });
  if (!status) return null;

  const { scan, analysis, metadata } = status;
  const done = analysis.done + (running ? analysis.progress : 0);
  const share = analysis.total ? Math.min(1, done / analysis.total) : 0;
  const light = lightOf(wall.data);
  const phase = analysis.progress < 0.9 ? 0 : 1;

  if (!scan.running && analysis.total === 0 && metadata.pending === 0)
    return null;

  return (
    <section className="verwaltung-einlesen" aria-label="Fortschritt">
      {scan.running && (
        <p className="verwaltung-scan" role="status">
          <strong>Dateien werden eingelesen</strong>
          <span>
            {scan.libraryName}
            {scan.total > 0 &&
              ` · ${String(scan.done)} von ${String(scan.total)}`}
          </span>
        </p>
      )}
      {metadata.pending > 0 && (
        <p className="verwaltung-leise" role="status">
          Angaben zu {metadata.pending} Titeln werden noch geholt.
        </p>
      )}
      {analysis.total > 0 && (
        <>
          <div
            className="verwaltung-spur"
            role="progressbar"
            aria-label="Gemessene Dateien"
            aria-valuemin={0}
            aria-valuemax={analysis.total}
            aria-valuenow={analysis.done}
          >
            <span
              className="verwaltung-spur-fuellung"
              data-laeuft={running ? '' : undefined}
              style={{ clipPath: `inset(0 ${String(100 - share * 100)}% 0 0)` }}
            >
              {light ? <Lichtspur light={light} /> : <i />}
            </span>
          </div>
          <div className="verwaltung-spur-text" role="status">
            <p>
              <strong>
                {running
                  ? (analysis.current ?? 'Ein Titel wird gemessen')
                  : !analysis.enabled
                    ? 'Die Messung ist abgeschaltet'
                    : analysis.done >= analysis.total
                      ? 'Alles gemessen'
                      : 'Die Messung wartet'}
              </strong>
              <span>
                {analysis.done} von {analysis.total} Dateien
                {running &&
                  ` · diese zu ${String(Math.round(analysis.progress * 100))} %`}
                {analysis.failed > 0 &&
                  ` · ${String(analysis.failed)} nicht lesbar`}
              </span>
            </p>
            {running && (
              <ul className="verwaltung-ergebnisse">
                {PRODUCTS.map((product, index) =>
                  index === 2 && item && item.type !== 'episode' ? null : (
                    <li
                      key={product}
                      data-jetzt={index === phase ? '' : undefined}
                      data-fertig={index < phase ? '' : undefined}
                    >
                      {product}
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Die Proben aller Filme sind je 144 Byte, ihr Base64 lässt sich anhängen. */
function lightOf(films: WallItem[] | undefined): string | undefined {
  const text = films?.map((film) => film.light).join('');
  return text || undefined;
}
