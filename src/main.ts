import './styles/main.css';
import { GameManager } from './core/GameManager';

const bootstrap = async () => {
  const game = new GameManager();
  await game.init();

  window.addEventListener('beforeunload', () => {
    game.dispose();
  });
};

void bootstrap();
