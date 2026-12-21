import { scanImage, toGray } from '@fastxhorizon/fxh-code';

self.onmessage = ({ data: { data, width, height } }) => {
  self.postMessage(scanImage(toGray({ data: new Uint8ClampedArray(data), width, height })));
};
