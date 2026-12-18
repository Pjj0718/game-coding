const characters = {
  jump: [
    '.##....##.',
    '#ww#..#ww#',
    '#wp#..#pw#',
    '#wp####pw#',
    '#wwwwwwww#',
    '#w#wwww#w#',
    '#w#wwww#w#',
    '#ppwwwwpp#',
    '.##w##w##.',
    '..#rrrr#..',
  ],
  tide: [
    '...####...',
    '..#wwww#..',
    '.#wttttt#.',
    '#wttttttt#',
    '#tttttttt#',
    '#tt#tt#tt#',
    '#ppttttpp#',
    '.########.',
    '..#t##t#..',
    '..#..#..#.',
  ],
  pairs: [
    '..........',
    '..##..##..',
    '.#pp##pp#.',
    '#pwpppppp#',
    '#wppppppp#',
    '#pppppppp#',
    '.#prrrrp#.',
    '..#prrp#..',
    '...#pp#...',
    '....##....',
  ],
  cat: [
    '.#......#.',
    '#o#....#o#',
    '#oo####oo#',
    '#oowwwwwo#',
    '#oowwwwwo#',
    '#w#wwww#w#',
    '#w#wwww#w#',
    '#ppw##wpp#',
    '.#wwwwww#.',
    '..######..',
  ],
  alien: [
    '...#..#...',
    '..#....#..',
    '..######..',
    '.#tttttt#.',
    '#tttttttt#',
    '#tt#tt#tt#',
    '#tt#tt#tt#',
    '#tttttttt#',
    '.#tttttt#.',
    '..##..##..',
  ],
  star: [
    '....##....',
    '...#yy#...',
    '...#ww#...',
    '###yyyy###',
    '#wyyyyyyy#',
    '.#y#yy#y#.',
    '..#yyyy#..',
    '.#yyyyyy#.',
    '.#yy##yy#.',
    '.###..###.',
  ],
}
const palette: Record<string, string> = {
  '#': '#251940',
  w: '#fffbea',
  p: '#ff90af',
  r: '#f24f6c',
  y: '#ffd34e',
  o: '#ffa35b',
  t: '#77eff1',
}
export default function Pixel({ id }: { id: string }) {
  const index = [...id].reduce((n, c) => n + c.charCodeAt(0), 0)
  const key: keyof typeof characters =
    id === 'jump'
      ? 'jump'
      : id === 'tide'
        ? 'tide'
        : id === 'pairs'
          ? 'pairs'
          : id === 'luna'
            ? 'cat'
            : (['cat', 'star', 'alien'] as const)[index % 3]
  const bg = {
    jump: '#9270db',
    tide: '#1667a2',
    pairs: '#ffba88',
    alien: '#997bea',
    cat: '#ffd5a5',
    star: '#8d73da',
  }[key]
  return (
    <svg
      className="pixel-avatar"
      aria-hidden="true"
      viewBox="-2 -2 14 14"
      style={{ background: bg }}
      shapeRendering="crispEdges"
    >
      {characters[key].map((row, y) =>
        [...row].map(
          (color, x) =>
            palette[color] && (
              <rect key={y * 10 + x} x={x} y={y} width="1" height="1" fill={palette[color]} />
            ),
        ),
      )}
    </svg>
  )
}
