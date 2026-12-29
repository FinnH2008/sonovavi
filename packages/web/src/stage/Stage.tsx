import { useEffect, useRef, useState } from 'react';
import { useStage } from './stage.js';
import './stage.css';

interface Layer {
  key: number;
  image: string;
}

export function Stage() {
  const { image, dim } = useStage();
  const [layers, setLayers] = useState<Layer[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    if (!image) {
      setLayers([]);
      return;
    }
    counter.current += 1;
    const key = counter.current;
    setLayers((before) => [...before.slice(-1), { key, image }]);
    const timer = setTimeout(() => {
      setLayers((now) => now.filter((layer) => layer.key >= key));
    }, 1400);
    return () => {
      clearTimeout(timer);
    };
  }, [image]);

  return (
    <div className="leinwand" style={{ '--dim': dim }} aria-hidden="true">
      <div className="leinwand-licht" />
      {layers.map((layer) => (
        <div key={layer.key} className="leinwand-bild">
          <img src={layer.image} alt="" />
        </div>
      ))}
      <div className="leinwand-schatten" />
    </div>
  );
}
