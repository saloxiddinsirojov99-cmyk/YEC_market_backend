import {
  UniversalSearchService,
  expandSynonyms,
  getLevenshteinDistance,
  normalizeSearchText,
  parseDimensionQuery,
  parseSizeFilter,
  transliterateCyrillic,
} from './universal-search.service';

describe('Universal search — text normalisation', () => {
  it('transliterates Uzbek Cyrillic to Latin', () => {
    expect(transliterateCyrillic('акрил')).toBe('akril');
    expect(transliterateCyrillic('хлопок')).toBe('xlopok');
    expect(transliterateCyrillic('пахта')).toBe('paxta');
    expect(transliterateCyrillic('шёлк')).toBe('shyolk');
  });

  it('normalises case, apostrophes, dashes and spacing', () => {
    expect(normalizeSearchText('  Verona  ')).toBe('verona');
    expect(normalizeSearchText("To'qimachi  gilam")).toBe('toqimachi gilam');
    expect(normalizeSearchText('PAXTA + AKRIL')).toBe('paxta akril');
    expect(normalizeSearchText('L012D')).toBe('l012d');
    expect(normalizeSearchText('акрил')).toBe('akril');
  });

  it('keeps multi-word queries searchable after punctuation cleanup', () => {
    expect(normalizeSearchText('trio white, 200x300')).toBe('trio white 200x300');
  });
});

describe('Universal search — material synonyms', () => {
  const materialTermsFor = (query: string) =>
    expandSynonyms(normalizeSearchText(query)).materialTerms;

  it.each([
    ['acril'],
    ['akril'],
    ['акрил'],
    ['acrylic'],
    ['akрил'],
    ['Acrylic'],
  ])('maps every acrylic spelling "%s" to the same material group', (query) => {
    const terms = materialTermsFor(query);
    expect(terms).toContain('akril');
    expect(terms).toContain('acrylic');
  });

  it.each([['paxta'], ['cotton'], ['хлопок'], ['xlopok'], ['ПаХтА']])(
    'maps every cotton spelling "%s" to the same material group',
    (query) => {
      const terms = materialTermsFor(query);
      expect(terms).toContain('paxta');
      expect(terms).toContain('cotton');
    },
  );

  it('maps polyester and polypropylene spellings used in the database', () => {
    expect(materialTermsFor('poliester')).toContain('polyester');
    expect(materialTermsFor('полипропилен')).toContain('polypropylene');
  });

  it('does not treat an unknown word as a material', () => {
    expect(materialTermsFor('verona')).toHaveLength(0);
  });

  it('replaces the origin alias "eron" with the catalogue term "iran"', () => {
    const expansion = expandSynonyms(normalizeSearchText('eron'));
    expect(expansion.nameTerms).toContain('iran');
    expect(expansion.nameTerms).not.toContain('eron');
  });

  it('keeps product names untouched', () => {
    const expansion = expandSynonyms(normalizeSearchText('verona'));
    expect(expansion.nameTerms).toEqual(['verona']);
  });
});

describe('Universal search — dimension parser', () => {
  const dims = (query: string) => {
    const parsed = parseDimensionQuery(query);
    return parsed ? [parsed.widthCm, parsed.lengthCm] : null;
  };

  it.each([
    ['2 3', [200, 300]],
    ['2x3', [200, 300]],
    ['2 x 3', [200, 300]],
    ['2X3', [200, 300]],
    ['2*3', [200, 300]],
    ['2,3', [200, 300]],
    ['2 ga 3', [200, 300]],
    ['2 by 3', [200, 300]],
    ['200 300', [200, 300]],
    ['200x300', [200, 300]],
    ['200 sm x 300 sm', [200, 300]],
    ['2 metr 3 metr', [200, 300]],
    ['2 metrlik 3 metrlik', [200, 300]],
    ['2.5x3.5', [250, 350]],
    ['2,5x3,5', [250, 350]],
    // Width is always the first number - it is never swapped with length.
    ['3x2', [300, 200]],
    ['4x3', [400, 300]],
    ['3x4.8', [300, 480]],
    ['3 4.8', [300, 480]],
    ['3,4.8', [300, 480]],
    ['3x4,8', [300, 480]],
  ])('parses "%s" as %j', (query, expected) => {
    expect(dims(query)).toEqual(expected);
  });

  it.each([
    ['2.33x3', [233, 300]],
    ['2.33 3', [233, 300]],
    ['2,33x3', [233, 300]],
    ['2,33 3', [233, 300]],
    ['233x300', [233, 300]],
  ])('parses the decimal-centimetre form "%s" as %j', (query, expected) => {
    expect(dims(query)).toEqual(expected);
  });

  it.each([['verona'], ['L012D'], ['gilam 2x3 uchun'], ['akril'], ['']])(
    'does not treat "%s" as a dimension query',
    (query) => {
      expect(parseDimensionQuery(query)).toBeNull();
    },
  );

  it('parses the filter panel size values', () => {
    expect(parseSizeFilter('200 sm x 300 sm')).toMatchObject({
      widthCm: 200,
      lengthCm: 300,
    });
    expect(parseSizeFilter('2x3')).toMatchObject({ widthCm: 200, lengthCm: 300 });
    expect(parseSizeFilter('150x230 sm')).toMatchObject({
      widthCm: 150,
      lengthCm: 230,
    });
  });

  it('produces readable Uzbek labels', () => {
    const parsed = parseDimensionQuery('2.33x3');
    expect(parsed?.displayMeters).toBe('2,33 × 3 metr');
    expect(parsed?.displayCm).toBe('233 × 300 sm');
  });

  it.each([['2 metr'], ['2m'], ['2 m'], ['200 sm'], ['200cm']])(
    'parses the width-only query "%s" as 200 cm with no length',
    (query) => {
      expect(parseDimensionQuery(query)).toMatchObject({
        widthCm: 200,
        lengthCm: 0,
      });
    },
  );
});

describe('Universal search — inventory millimetre units', () => {
  const makeService = (queryRaw: jest.Mock) =>
    new UniversalSearchService({ $queryRaw: queryRaw } as any);

  it('compares ready inventory dimensions in millimetres, not centimetres', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const service = makeService(queryRaw);
    const dimension = parseDimensionQuery('2x3')!;

    await (service as any).readyIds(dimension, { materialTerms: [] });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const values = queryRaw.mock.calls[0].slice(1);
    // widthMm = 2 000 ± 10, lengthMm = 3 000 ± 10 (both orientations).
    expect(values).toEqual(expect.arrayContaining([1990, 2010, 2990, 3010]));
    expect(values).not.toContain(190);
    expect(values).not.toContain(210);
    expect(values).not.toContain(290);
    expect(values).not.toContain(310);
  });

  it('uses millimetres inside the combined text + size filter', () => {
    const service = makeService(jest.fn());
    const fragment = (service as any).buildFilterFragment({
      materialTerms: [],
      dimension: parseDimensionQuery('2x3')!,
    });

    expect(fragment.values).toEqual(
      expect.arrayContaining([1990, 2010, 2990, 3010]),
    );
    expect(fragment.values).not.toContain(190);
  });

  it('sends a single width query ("2 metr") to the roll width search', async () => {
    const queryRaw = jest.fn().mockResolvedValue([
      { id: 'roll-1', createdAt: new Date('2026-01-01') },
    ]);
    const carpet = {
      findMany: jest.fn().mockResolvedValue([{ id: 'roll-1', name: 'Roll' }]),
    };
    const service = new UniversalSearchService({ $queryRaw: queryRaw, carpet } as any);

    const result = await service.search({ search: '2 metr', limit: 10 });

    expect(result.search.mode).toBe('DIMENSION');
    expect(result.meta.total).toBe(1);
    expect(result.search.groups).toEqual([
      expect.objectContaining({ key: 'ROLL_WIDTH_W', total: 1 }),
    ]);
    expect(queryRaw.mock.calls[0].slice(1)).toContain(200);
  });
});

describe('Universal search — typo distance', () => {
  it('measures edit distance for typo correction', () => {
    expect(getLevenshteinDistance('verona', 'verona')).toBe(0);
    expect(getLevenshteinDistance('verona', 'verena')).toBe(1);
    expect(getLevenshteinDistance('akril', 'acril')).toBe(1);
    expect(getLevenshteinDistance('zeugma', 'zuegma')).toBe(2);
  });
});
