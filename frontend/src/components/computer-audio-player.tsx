import type { CSSProperties } from 'react';
import '@videojs/react/audio/skin.css';
import { Audio, AudioPlayer, AudioSkin } from '@videojs/react/audio';

/**
 * An audio file in the file browser, played with Video.js v10's audio skin (loaded on demand, like the chat's video
 * player). Only the metadata loads until it is played; seeking asks for byte ranges.
 */
export default function ComputerAudioPlayer({ src, name }: { src: string; name: string }) {
  return (
    <AudioPlayer>
      <AudioSkin style={{ width: '100%' } as CSSProperties}>
        <Audio src={src} preload="metadata" aria-label={`Audio: ${name}`} />
      </AudioSkin>
    </AudioPlayer>
  );
}
