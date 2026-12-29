import type { ApiDevice } from '@sonovavi/core/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { clock, date } from '../../lib/format.js';
import { useUser } from '../../lib/session.js';
import { Button, ButtonLink } from '../../ui/Button.js';
import { Dialog } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';
import { toast, toastError } from '../../ui/toast.js';

function lastSeen(at: number): string {
  const today = new Date(at).toDateString() === new Date().toDateString();
  return `zuletzt ${today ? 'heute' : `am ${date(at)}`} um ${clock(at)}`;
}

export function Geraete() {
  const user = useUser();
  const client = useQueryClient();
  const devices = useQuery({
    queryKey: ['devices'],
    queryFn: () => api.get<ApiDevice[]>('/devices'),
    staleTime: 0,
  });
  const [leaving, setLeaving] = useState<ApiDevice>();
  const remove = useMutation({
    mutationFn: (device: ApiDevice) => api.delete(`/devices/${device.id}`),
    onSuccess: (_data, device) => {
      toast(`${device.deviceName} ist abgemeldet.`);
    },
    onError: toastError,
    onSettled: () => client.invalidateQueries({ queryKey: ['devices'] }),
  });
  // Das eigene Gerät zuerst, danach nach letzter Nutzung.
  const list = devices.data?.toSorted(
    (a, b) =>
      Number(b.isCurrent) - Number(a.isCurrent) || b.lastSeenAt - a.lastSeenAt,
  );

  return (
    <>
      <section>
        <h2>Angemeldete Geräte</h2>
        {devices.error ? (
          <div className="einstellungen-zeile" role="alert">
            <p>{devices.error.message}</p>
            <Button
              icon="refresh"
              onClick={() => {
                void devices.refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          </div>
        ) : (
          <ul className="geraete" aria-busy={devices.isPending}>
            {list?.map((device, i) => (
              <li key={device.id} className="taucht-auf" style={{ '--i': i }}>
                <Icon name="tv" size={26} />
                <p>
                  <strong>
                    {device.deviceName}
                    {device.isCurrent && <em>Dieses Gerät</em>}
                  </strong>
                  <small>
                    {[
                      device.client,
                      user.isAdmin ? device.userName : '',
                      lastSeen(device.lastSeenAt),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </p>
                {!device.isCurrent && (
                  <Button
                    size="small"
                    aria-label={`${device.deviceName} abmelden`}
                    onClick={() => {
                      setLeaving(device);
                    }}
                  >
                    Abmelden
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <p className="einstellungen-leise">
          Fernseher oder Handy zeigen einen Code bei „Quick Connect“?
        </p>
        <div>
          <ButtonLink to="/verbinden" icon="link">
            Gerät verbinden
          </ButtonLink>
        </div>
      </section>
      <Dialog
        open={leaving !== undefined}
        onClose={() => {
          setLeaving(undefined);
        }}
        title="Gerät abmelden?"
      >
        <p className="einstellungen-leise">
          {leaving?.client} auf {leaving?.deviceName} muss sich danach neu
          anmelden.
        </p>
        <div className="dialog-knoepfe">
          <Button
            kind="plain"
            data-zuerst=""
            onClick={() => {
              setLeaving(undefined);
            }}
          >
            Abbrechen
          </Button>
          <Button
            kind="danger"
            onClick={() => {
              if (leaving) remove.mutate(leaving);
              setLeaving(undefined);
            }}
          >
            Abmelden
          </Button>
        </div>
      </Dialog>
    </>
  );
}
