import type { AccessReport } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { Button } from '../../ui/Button.js';
import { Laden } from './gemeinsam.js';

export default function Zugriff() {
  const { data, error, refetch } = useQuery({
    queryKey: ['admin', 'access'],
    queryFn: () => api.get<AccessReport>('/admin/access'),
  });

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Zugriff</h2>
        <Button
          icon="refresh"
          onClick={() => {
            void refetch();
          }}
        >
          Neu prüfen
        </Button>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        So sieht der Server die Anfrage von diesem Gerät. Rufe die Seite über
        denselben Weg auf, den du prüfen willst, etwa mit dem Handy im
        Mobilfunknetz.
      </p>
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <>
          {data.warnings.map((warning) => (
            <div key={warning.title} className="verwaltung-warnung">
              <strong>{warning.title}</strong>
              <p>{warning.text}</p>
            </div>
          ))}
          <section className="verwaltung-gruppe">
            <h2>Diese Verbindung</h2>
            <dl className="verwaltung-daten">
              {[
                ['Deine Adresse', data.address],
                ['Gegenüber des Servers', data.socketAddress],
                ['Gilt als', data.remote ? 'Unterwegs' : 'Heimnetz'],
                ['Protokoll', data.protocol === 'https' ? 'HTTPS' : 'HTTP'],
                ['TRUST_PROXY', data.trustProxy ? 'an' : 'aus'],
                ...data.headers.map((h) => [h.name, h.value]),
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </>
  );
}
