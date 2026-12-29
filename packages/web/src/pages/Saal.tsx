import type { Room, ServerEvent } from '@sonovavi/core/browser';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { duration } from '../lib/format.js';
import { navigate } from '../lib/router.js';
import { enterRoom, leaveRoom } from '../lib/rooms.js';
import { useServerEvent, useUser } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { backdropOf, setStage, useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { Icon } from '../ui/Icon.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import { toast, toastError } from '../ui/toast.js';
import './saal.css';

/** Foyer vor dem gemeinsamen Film: Wer da ist, sieht man an den Plätzen. */
export default function Saal({ code }: { code?: string }) {
  return code ? <Foyer code={code.toUpperCase()} /> : <Door />;
}

function Door() {
  const [code, setCode] = useState('');
  useQuietStage();
  return (
    <Page
      title="Gemeinsam schauen"
      lead="Jemand hat einen Saal geöffnet? Gib den Code ein, dann läuft der Film bei allen zur selben Sekunde."
    >
      <form
        className="saaltuer"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.length === 4) navigate(`/saal/${code}`);
        }}
      >
        <input
          value={code}
          onChange={(event) => {
            setCode(
              event.currentTarget.value
                .toUpperCase()
                .replace(/[^A-Z]/g, '')
                .slice(0, 4),
            );
          }}
          aria-label="Code mit vier Buchstaben"
          placeholder="KINO"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          data-zuerst=""
        />
        <Button
          type="submit"
          kind="primary"
          size="large"
          disabled={code.length < 4}
        >
          Eintreten
        </Button>
      </form>
      <p className="saaltuer-hinweis">
        Einen eigenen Saal öffnest du auf der Seite eines Films über das Menü
        mit den drei Punkten.
      </p>
    </Page>
  );
}

function Foyer({ code }: { code: string }) {
  const user = useUser();
  const [room, setRoom] = useState<Room>();
  const [missing, setMissing] = useState<string>();

  useEffect(() => {
    let gone = false;
    enterRoom(code).then(
      (joined) => {
        if (gone) return;
        setRoom(joined);
        setStage({
          image: backdropOf(joined.item),
          colors: joined.item.colors,
          dim: 0.3,
        });
      },
      (error: unknown) => {
        if (!gone)
          setMissing(
            error instanceof Error ? error.message : 'Der Saal ist zu.',
          );
      },
    );
    return () => {
      gone = true;
      leaveRoom(code);
    };
  }, [code]);

  const goIn = useCallback(
    (now: Room) => {
      navigate(`/abspielen/${now.item.id}?saal=${code}`, { replace: true });
    },
    [code],
  );
  useServerEvent(
    useCallback(
      (event: ServerEvent) => {
        if (event.type !== 'room' || event.code !== code || !event.room) return;
        setRoom(event.room);
        if (event.room.playing) goIn(event.room);
      },
      [code, goIn],
    ),
  );

  if (missing)
    return (
      <div className="seite">
        <Empty
          icon="people"
          title="Diesen Saal gibt es nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                navigate('/saal', { replace: true });
              }}
            >
              Anderen Code eingeben
            </Button>
          }
        >
          {missing}
        </Empty>
      </div>
    );
  if (!room) return <div className="seite-laedt" />;

  const start = async () => {
    try {
      const next = await api.post<Room>(`/rooms/${code}/state`, {
        playing: true,
        positionMs: room.positionMs,
      });
      goIn(next);
    } catch (error) {
      toastError(error);
    }
  };
  const invite = async () => {
    const url = `${window.location.origin}/saal/${code}`;
    try {
      if (navigator.share)
        await navigator.share({ url, title: room.item.title });
      else {
        await navigator.clipboard.writeText(url);
        toast('Einladung kopiert');
      }
    } catch {
      toast(url);
    }
  };
  // Mindestens zwei Reihen zu acht, damit der Saal nach Saal aussieht.
  const seats = Math.max(16, Math.ceil(room.members.length / 8) * 8);

  return (
    <div className="foyer">
      <p className="foyer-film">
        {room.item.title}
        <span>{duration(room.item.runtimeMs)}</span>
      </p>
      <h1 className="breitwand" aria-label={`Code ${code.split('').join(' ')}`}>
        {[...code].map((letter, i) => (
          <span
            key={`${String(i)}${letter}`}
            className="entzerrt"
            style={{ animationDelay: `${String(i * 90)}ms` }}
          >
            {letter}
          </span>
        ))}
      </h1>
      <Lichtspur light={room.item.light} className="foyer-leinwand" />
      <ul className="foyer-plaetze">
        {Array.from({ length: seats }, (_, i) => {
          const member = room.members[seatOrder(i, seats, room.members.length)];
          return (
            <li
              key={i}
              style={member ? { background: member.color } : {}}
              data-besetzt={member ? '' : undefined}
              title={member?.name}
            >
              {member?.name.slice(0, 1).toUpperCase()}
            </li>
          );
        })}
      </ul>
      <p className="foyer-leute">
        {room.members
          .map((m) => (m.userId === user.id ? 'du' : m.name))
          .join(', ')}{' '}
        {room.members.length === 1 ? 'bist als Erstes da' : 'sind da'}
      </p>
      <div className="foyer-knoepfe">
        <Button
          kind="primary"
          size="large"
          icon="play"
          data-zuerst=""
          onClick={() => {
            void start();
          }}
        >
          Film ab für alle
        </Button>
        <Button
          size="large"
          onClick={() => {
            void invite();
          }}
        >
          <Icon name="link" size={20} /> Einladen
        </Button>
      </div>
    </div>
  );
}

/** Die besten Plätze sind in der Mitte der letzten Reihe. */
function seatOrder(index: number, seats: number, people: number): number {
  const perRow = 8;
  const rows = seats / perRow;
  const row = rows - 1 - Math.floor(index / perRow);
  const column = index % perRow;
  const middle = column >= 4 ? (column - 4) * 2 : (3 - column) * 2 + 1;
  const rank = row * perRow + middle;
  return rank < people ? rank : -1;
}
