import { parse } from 'react-native-svg';
import { inlineStyles } from 'react-native-svg/css';

it('applies SVG styles only to shapes matching the selector', () => {
  const svg = parse(
    '<svg><style>svg > rect.winner { fill: red }</style>' +
      '<rect class="winner"/><rect class="other"/></svg>',
    inlineStyles,
  );
  expect(svg?.children.at(-2)).toHaveProperty('props.style.fill', 'red');
  expect(svg?.children.at(-1)).toHaveProperty('props');
  expect(svg?.children.at(-1)).not.toHaveProperty('props.style.fill');
});
