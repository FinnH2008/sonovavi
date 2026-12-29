/**
 * Geräteprofile der Apps. Gelesen wird ohne Rücksicht auf Groß- und
 * Kleinschreibung, weil ASP.NET das ebenso tut und die Clients sich darauf
 * verlassen.
 */
export type ConditionOperator =
  'Equals' | 'NotEquals' | 'LessThanEqual' | 'GreaterThanEqual' | 'EqualsAny';

export interface ProfileCondition {
  condition: ConditionOperator;
  property: string;
  value: string;
  isRequired: boolean;
}

export interface DirectPlayProfile {
  type: string;
  container: string;
  videoCodec: string;
  audioCodec: string;
}

export interface TranscodingProfile extends DirectPlayProfile {
  protocol: string;
  context: string;
  maxAudioChannels?: number;
}

export interface CodecProfile {
  type: string;
  codec: string;
  container: string;
  conditions: ProfileCondition[];
  applyConditions: ProfileCondition[];
}

export interface ContainerProfile {
  type: string;
  container: string;
  conditions: ProfileCondition[];
}

export interface SubtitleProfile {
  format: string;
  method: string;
}

export interface DeviceProfile {
  maxStreamingBitrate?: number;
  directPlayProfiles: DirectPlayProfile[];
  transcodingProfiles: TranscodingProfile[];
  codecProfiles: CodecProfile[];
  containerProfiles: ContainerProfile[];
  subtitleProfiles: SubtitleProfile[];
}

type Bag = Record<string, unknown>;

/** Alle Schlüssel einer Ebene klein, damit „Container“ und „container“ gleich sind. */
function bag(value: unknown): Bag {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key.toLowerCase(), entry]),
  );
}

function list(value: unknown): Bag[] {
  return Array.isArray(value) ? value.map(bag) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

function positive(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

const OPERATORS: readonly ConditionOperator[] = [
  'Equals',
  'NotEquals',
  'LessThanEqual',
  'GreaterThanEqual',
  'EqualsAny',
];

function conditions(value: unknown): ProfileCondition[] {
  return list(value).flatMap((entry) => {
    const operator = OPERATORS.find(
      (name) => name.toLowerCase() === text(entry.condition).toLowerCase(),
    );
    if (!operator) return [];
    return [
      {
        condition: operator,
        property: text(entry.property).toLowerCase(),
        value: text(entry.value),
        isRequired: String(entry.isrequired).toLowerCase() === 'true',
      },
    ];
  });
}

const directPlay = (entry: Bag): DirectPlayProfile => ({
  type: text(entry.type).toLowerCase() || 'video',
  container: text(entry.container),
  videoCodec: text(entry.videocodec),
  audioCodec: text(entry.audiocodec),
});

export function parseDeviceProfile(value: unknown): DeviceProfile | undefined {
  const root = bag(value);
  if (Object.keys(root).length === 0) return undefined;
  const maxStreamingBitrate = positive(root.maxstreamingbitrate);
  return {
    ...(maxStreamingBitrate && { maxStreamingBitrate }),
    directPlayProfiles: list(root.directplayprofiles).map(directPlay),
    transcodingProfiles: list(root.transcodingprofiles).map((entry) => {
      const maxAudioChannels = positive(entry.maxaudiochannels);
      return {
        ...directPlay(entry),
        protocol: text(entry.protocol).toLowerCase() || 'http',
        context: text(entry.context).toLowerCase() || 'streaming',
        ...(maxAudioChannels && { maxAudioChannels }),
      };
    }),
    codecProfiles: list(root.codecprofiles).map((entry) => ({
      type: text(entry.type).toLowerCase(),
      codec: text(entry.codec),
      container: text(entry.container),
      conditions: conditions(entry.conditions),
      applyConditions: conditions(entry.applyconditions),
    })),
    containerProfiles: list(root.containerprofiles).map((entry) => ({
      type: text(entry.type).toLowerCase(),
      container: text(entry.container),
      conditions: conditions(entry.conditions),
    })),
    subtitleProfiles: list(root.subtitleprofiles).map((entry) => ({
      format: text(entry.format).toLowerCase(),
      method: text(entry.method).toLowerCase(),
    })),
  };
}
