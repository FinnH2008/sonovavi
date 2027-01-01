import type { ItemDetail } from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '../../../lib/queries.js';
import { ButtonLink } from '../../../ui/Button.js';
import { SubtitleSearch } from '../../../ui/SubtitleSearch.js';
import { useProviders } from '../Dienste.js';
import { Laden } from '../gemeinsam.js';

export default function Untertitel({ item }: { item: ItemDetail }) {
  const providers = useProviders();
  const client = useQueryClient();
  const present = item.files[0]?.subtitles ?? [];
  const hasKey = providers.data?.find((p) => p.id === 'opensubtitles')?.hasKey;

  return (
    <div className="bearbeiten-untertitel">
      <section>
        <h2>Vorhanden</h2>
        {present.length === 0 ? (
          <p className="verwaltung-leise">Zu dieser Datei noch keine.</p>
        ) : (
          <ul className="bearbeiten-vorhanden">
            {present.map((track) => (
              <li key={track.index}>{track.label}</li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>Bei OpenSubtitles suchen</h2>
        {!providers.data ? (
          <Laden error={providers.error} retry={providers.refetch} rows={1} />
        ) : !hasKey ? (
          <>
            <p className="verwaltung-leise">
              Für die Suche braucht der Server einen kostenlosen Schlüssel von
              OpenSubtitles. Du hinterlegst ihn unter Verwaltung, Dienste.
            </p>
            <div>
              <ButtonLink to="/verwaltung/dienste">
                Schlüssel hinterlegen
              </ButtonLink>
            </div>
          </>
        ) : (
          <SubtitleSearch
            itemId={item.id}
            onLoaded={() =>
              client.invalidateQueries({ queryKey: keys.item(item.id) })
            }
          />
        )}
      </section>
    </div>
  );
}
