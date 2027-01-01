import { describe, expect, it } from 'vitest';
import { createStore } from '../index.js';

describe('Sprache je Bibliothek', () => {
  it('lässt sich setzen und zurücknehmen', () => {
    const { libraries, close } = createStore(':memory:');
    const { id } = libraries.create({
      name: 'Filme',
      kind: 'movies',
      paths: ['/m'],
    });
    libraries.update(id, { metadataLanguage: 'en' });
    libraries.update(id, { name: 'Movies' });
    expect(libraries.get(id)?.metadataLanguage).toBe('en');
    libraries.update(id, { metadataLanguage: null });
    expect(libraries.get(id)?.metadataLanguage).toBeNull();
    close();
  });
});
