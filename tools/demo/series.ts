import type { CastEntry, Setting } from './catalog.js';

export interface Episode {
  title: string;
  plot: string;
  runtime: number;
  lines: readonly string[];
}

export interface Series {
  id: string;
  title: string;
  year: number;
  genres: readonly string[];
  fsk: 6 | 12 | 16;
  tagline: string;
  plot: string;
  creator: string;
  cast: readonly CastEntry[];
  rating: number;
  votes: number;
  studio: string;
  settings: readonly Setting[];
  logo?: boolean;
  /** Motiv des Vorspanns in Hertz, je Ton eine halbe Sekunde. */
  motif: readonly number[];
  seasons: readonly (readonly Episode[])[];
}

export const SERIES: readonly Series[] = [
  {
    id: 'hafenamt',
    title: 'Hafenamt 7',
    year: 2018,
    genres: ['Krimi', 'Drama'],
    fsk: 12,
    tagline: 'Alles kommt irgendwann durch den Zoll.',
    plot: 'Das Hafenamt 7 ist die kleinste Dienststelle im größten Hafen des Nordens. Zollinspektorin Toni Harms und ihr Kollege Bruno prüfen, was niemand prüfen will: verwaiste Container, falsche Frachtbriefe und einmal eine Giraffe.',
    creator: 'Pauline Fricke',
    cast: [
      ['Juna Okafor', 'Toni Harms'],
      ['Benno Radtke', 'Bruno Wieck'],
      ['Leonard Quaas', 'Amtsvorsteher Clausen'],
      ['Tarek Nassar', 'Kranführer Sami'],
    ],
    rating: 8.0,
    votes: 15200,
    studio: 'Weitwinkel',
    settings: ['harbor', 'room', 'harbor', 'city', 'sea'],
    logo: true,
    motif: [220, 262, 330, 294, 220, 392, 330, 262, 247, 220],
    seasons: [
      [
        {
          title: 'Fracht ohne Absender',
          plot: 'Ein Container aus dem Nichts steht an Kai 4. Toni will ihn öffnen, Bruno will erst frühstücken.',
          runtime: 48,
          lines: [
            'Kein Absender, kein Empfänger, aber es tickt.',
            'Bei uns tickt höchstens die Stechuhr.',
            'Öffnen Sie nichts, was Sie nicht zumachen können.',
            'Das sind vierhundert Kuckucksuhren.',
            'Und eine geht falsch.',
          ],
        },
        {
          title: 'Zollfrei',
          plot: 'Auf einem Ausflugsschiff verschwinden Passagiere aus der Liste, aber nicht vom Deck.',
          runtime: 46,
          lines: [
            'Auf See gilt ein anderes Recht.',
            'Wir liegen noch am Kai.',
            'Dann gilt unseres.',
            'Zwölf Leute zu viel an Bord, und keiner will gehen.',
            'Die wollen alle nach Helgoland.',
          ],
        },
        {
          title: 'Die Giraffe',
          plot: 'Ein Zoo aus dem Süden hat eine Giraffe geschickt. Der Zoo aus dem Norden weiß nichts davon.',
          runtime: 49,
          lines: [
            'Die Papiere sagen Gartenmöbel.',
            'Das Gartenmöbel frisst meinen Schal.',
            'Sie braucht fünf Meter Deckenhöhe.',
            'Die Kantine hat vier.',
            'Dann trinkt sie eben im Sitzen.',
          ],
        },
        {
          title: 'Nebelhorn',
          plot: 'Jede Nacht um drei tutet ein Schiff, das seit Jahren verschrottet ist.',
          runtime: 44,
          lines: [
            'Die Gerda Marie wurde abgewrackt.',
            'Sie klingt aber sehr lebendig.',
            'Jemand hat das Horn gerettet.',
            'Mein Vater fuhr auf ihr.',
            'Dann lassen wir ihn noch einmal tuten.',
          ],
        },
        {
          title: 'Letzte Tide',
          plot: 'Die Dienststelle soll geschlossen werden, ausgerechnet als der erste große Fall auftaucht.',
          runtime: 53,
          lines: [
            'Freitag wird Amt sieben abgewickelt.',
            'Bis Freitag sind wir noch zuständig.',
            'Die Spur führt in die oberste Etage.',
            'Unterschreiben Sie nicht, Clausen.',
            'Die Flut wartet auf keinen Bescheid.',
          ],
        },
      ],
      [
        {
          title: 'Neue Besen',
          plot: 'Amt sieben hat überlebt, bekommt aber einen Chef mit Stoppuhr.',
          runtime: 47,
          lines: [
            'Jeder Container in neun Minuten.',
            'Und wenn jemand drin sitzt?',
            'Dann zehn.',
            'Ich habe Sie vermisst, Bruno. Nein.',
            'Es sitzt tatsächlich jemand drin.',
          ],
        },
        {
          title: 'Ebbe',
          plot: 'Bei Niedrigwasser taucht ein Fahrrad mit Zahlenschloss und Geschichte auf.',
          runtime: 45,
          lines: [
            'Das Rad liegt seit 1989 im Schlick.',
            'Das Schloss ist neu.',
            'Wer schließt ein versunkenes Rad ab?',
            'Jemand, der wiederkommt.',
            'Die Zahl ist mein Geburtstag.',
          ],
        },
        {
          title: 'Stückgut',
          plot: 'Sami findet in seiner Krankabine einen Brief, der nur von außen dorthin gekommen sein kann.',
          runtime: 50,
          lines: [
            'Die Kabine liegt sechzig Meter hoch.',
            'Briefträger klettern nicht so weit.',
            'Er ist an mich, vor meiner Geburt abgeschickt.',
            'Manche Post hat Umwege.',
            'Lies ihn unten vor.',
          ],
        },
        {
          title: 'Ankerplatz',
          plot: 'Ein Schiff liegt auf Reede und will weder herein noch fort.',
          runtime: 52,
          lines: [
            'Sie antworten nur mit Lichtzeichen.',
            'Kurz, kurz, lang.',
            'Das heißt: Wir warten auf jemanden.',
            'Auf wen?',
            'Auf dich, Toni.',
          ],
        },
      ],
    ],
  },
  {
    id: 'morgenrot',
    title: 'Pension Morgenrot',
    year: 2020,
    genres: ['Komödie', 'Drama', 'Familie'],
    fsk: 6,
    tagline: 'Halbpension, ganze Familie.',
    plot: 'Als ihre Mutter in Kur geht, übernimmt die Logistikerin Jana für drei Wochen die elterliche Pension an der Küste. Die Stammgäste haben eigene Schlüssel, eigene Regeln und keinerlei Absicht abzureisen.',
    creator: 'Gesa Morgenroth',
    cast: [
      ['Mira Eschbach', 'Jana'],
      ['Anouk Vermeulen', 'Mutter Traudel'],
      ['Jonas Weidlich', 'Herr Sommer aus Zimmer 3'],
      ['Ylva Korsgaard', 'Köchin Bea'],
      ['Rasmus Lindqvist', 'Vertreter Lasse'],
    ],
    rating: 7.6,
    votes: 6800,
    studio: 'Eulenhof',
    settings: ['room', 'meadow', 'sea', 'room'],
    logo: true,
    motif: [392, 494, 587, 494, 440, 523, 659, 587, 494, 392],
    seasons: [
      [
        {
          title: 'Zimmer mit Aussicht auf Ärger',
          plot: 'Jana will die Buchführung digitalisieren. Das Gästebuch ist dagegen.',
          runtime: 26,
          lines: [
            'Frühstück ist um acht, seit 1974.',
            'Ich führe eine Warteliste ein.',
            'Kind, hier wartet niemand, hier sitzt man.',
            'Wo ist der Schlüssel zu Zimmer drei?',
            'Den hat Zimmer drei.',
          ],
        },
        {
          title: 'Das weiche Ei',
          plot: 'Ein Hotelkritiker soll inkognito anreisen. Nun ist jeder Gast verdächtig.',
          runtime: 24,
          lines: [
            'Er notiert sich etwas!',
            'Das ist ein Kreuzworträtsel.',
            'Fluss in Sibirien, drei Buchstaben.',
            'Sagen Sie es ihm, und geben Sie ihm das gute Ei.',
            'Ich bin nur der Vertreter für Fußmatten.',
          ],
        },
        {
          title: 'Sturmflut im Keller',
          plot: 'Das Wasser kommt, die Gäste holen Badehosen.',
          runtime: 27,
          lines: [
            'Die Pumpe ist aus demselben Jahr wie ich.',
            'Dann weiß sie, wie man durchhält.',
            'Rettet zuerst die Marmelade.',
            'Ist das Mutters Koffer mit den Briefen?',
            'Manche Sachen werden nass und bleiben wahr.',
          ],
        },
        {
          title: 'Nebensaison',
          plot: 'Ohne Buchungen muss eine Idee her. Lasse hat eine, leider.',
          runtime: 25,
          lines: [
            'Wir werben mit Stille.',
            'Hier schreit jeden Morgen der Hahn.',
            'Wir werben mit regionaler Stille.',
            'Es hat jemand gebucht. Für ein ganzes Jahr.',
            'Wer bleibt denn ein Jahr?',
          ],
        },
        {
          title: 'Kurschatten',
          plot: 'Traudel ruft aus der Kur an und klingt verdächtig glücklich.',
          runtime: 28,
          lines: [
            'Mama, kicherst du?',
            'Das sind die Anwendungen.',
            'Anwendungen heißen nicht Günther.',
            'Ich komme vielleicht später zurück.',
            'Wie viel später?',
          ],
        },
        {
          title: 'Abreise',
          plot: 'Die drei Wochen sind um, und Jana packt sehr langsam.',
          runtime: 31,
          lines: [
            'Ihr Zug geht um zwölf.',
            'Es gibt auch einen um vier.',
            'Und morgen früh einen.',
            'Bleib bis zum Frühstück.',
            'Um acht, ich weiß. Seit 1974.',
          ],
        },
      ],
    ],
  },
  {
    id: 'wintersaat',
    title: 'Kolonie Wintersaat',
    year: 2024,
    genres: ['Science Fiction', 'Drama', 'Mystery'],
    fsk: 12,
    tagline: 'Die erste Ernte entscheidet.',
    plot: 'Auf dem Eismond Vesta Minor versorgt ein Gewächshaus dreihundert Siedler. Als die Agronomin Noa eine Pflanze findet, die niemand gesät hat, streitet die Kolonie, ob man sie essen, verbrennen oder begrüßen soll.',
    creator: 'Mikael Orsten',
    cast: [
      ['Nele Achterberg', 'Noa'],
      ['Tarek Nassar', 'Ratsvorsitzender Idris'],
      ['Zora Petrović', 'Älteste Magda'],
      ['Dario Belmonte', 'Ingenieur Vico'],
    ],
    rating: 8.4,
    votes: 21400,
    studio: 'Parallaxe',
    settings: ['snow', 'room', 'space', 'snow', 'forest'],
    logo: true,
    motif: [147, 220, 294, 277, 220, 175, 262, 330, 294, 220],
    seasons: [
      [
        {
          title: 'Keimling',
          plot: 'In Beet 12 wächst etwas mit sechs Blättern, und das Saatgutbuch kennt nur vier.',
          runtime: 51,
          lines: [
            'Das habe ich nicht gepflanzt.',
            'Dann hat es sich selbst gepflanzt.',
            'Samen brauchen jemanden, der sie trägt.',
            'Es dreht sich nach der Lampe. Nein, nach mir.',
            'Sag es keinem bis morgen.',
          ],
        },
        {
          title: 'Zuteilung',
          plot: 'Die Rationen werden gekürzt und alle Blicke gehen ins Gewächshaus.',
          runtime: 49,
          lines: [
            'Achthundert Gramm pro Woche.',
            'Meine Kinder wiegen weniger als im Herbst.',
            'Die Frucht ist reif.',
            'Keiner weiß, ob sie satt oder tot macht.',
            'Ich koste zuerst.',
          ],
        },
        {
          title: 'Wurzelwerk',
          plot: 'Unter dem Eis führen die Wurzeln weiter als jede Leitung.',
          runtime: 54,
          lines: [
            'Sie reichen bis unter die Schlafräume.',
            'Die Heizung läuft seit Dienstag ohne Strom.',
            'Sie wärmt uns.',
            'Nichts wärmt umsonst.',
            'Was will sie dafür?',
          ],
        },
        {
          title: 'Erntedank',
          plot: 'Der Rat stimmt ab, während draußen die lange Nacht beginnt.',
          runtime: 56,
          lines: [
            'Wer für das Feuer ist, hebt die Hand.',
            'Im Winter verbrennt man keinen Ofen.',
            'Sie hat meinen Namen gelernt.',
            'Pflanzen lernen nicht.',
            'Dann frag sie selbst.',
          ],
        },
      ],
      [
        {
          title: 'Zweite Saat',
          plot: 'Ein Jahr später ist die Kolonie grün, und die Versorgung von der Erde meldet sich an.',
          runtime: 48,
          lines: [
            'Sie kommen, um zu jäten.',
            'Sag ihnen, hier sei nichts gewachsen.',
            'Man sieht es vom Orbit aus.',
            'Versteck wenigstens die Kinder.',
            'Die Kinder leuchten ein bisschen.',
          ],
        },
        {
          title: 'Kältestarre',
          plot: 'Die Pflanze schläft ein und mit ihr die halbe Heizung.',
          runtime: 52,
          lines: [
            'Vierzehn Grad und fallend.',
            'Sie braucht Ruhe.',
            'Wir brauchen Wärme.',
            'Dann singen wir ihr nichts vor und warten.',
            'Magda, deine Hände sind eiskalt.',
          ],
        },
        {
          title: 'Ableger',
          plot: 'Vico will einen Steckling zur Erde schmuggeln.',
          runtime: 46,
          lines: [
            'Ein Blatt. Was soll schon passieren?',
            'Genau das haben wir auch gesagt.',
            'Unten hungern Millionen.',
            'Und wer fragt die Pflanze?',
            'Sie hat schon gepackt.',
          ],
        },
        {
          title: 'Heimat',
          plot: 'Die Siedler müssen wählen, ob Heimat ein Planet oder ein Beet ist.',
          runtime: 55,
          lines: [
            'Die Fähre startet in einer Stunde.',
            'Ich bin hier geboren worden, irgendwie.',
            'Grüß die Meere.',
            'Gieß sie jeden zweiten Tag.',
            'Sie gießt jetzt mich.',
          ],
        },
      ],
    ],
  },
];
