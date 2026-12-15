import { useEffect } from "react";
import L from "leaflet";
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";

type DispatchPlayer = {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  receivedAt: number;
  signalStatus: "fresh" | "aging";
};

function teamColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(hash) % 360} 72% 48%)`;
}

function playerIcon(player: DispatchPlayer) {
  const color = player.signalStatus==="aging"?"#bc782c":teamColor(player.teamName);
  return L.divIcon({
    className: "dispatch-marker-shell",
    html: `<span class="dispatch-marker" style="--marker-color:${color}"></span>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

function FitPoints({ players }: { players: DispatchPlayer[] }) {
  const map = useMap();
  const pointSignature = players.map((p) => `${p.playerId}`).join("|");
  useEffect(() => {
    if (!players.length) return;
    const bounds = L.latLngBounds(players.map((p) => [p.latitude, p.longitude] as [number, number]));
    if (players.length === 1) map.setView(bounds.getCenter(), 16);
    else map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }, [map, pointSignature, players.length===1 ? players[0].receivedAt : null]);
  return null;
}

export default function DispatchMap({ players }: { players: DispatchPlayer[] }) {
  const center: [number, number] = players.length
    ? [players[0].latitude, players[0].longitude]
    : [55.045, 60.108];

  const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

  return (
    <div className="dispatch-map">
      <MapContainer center={center} zoom={13} scrollWheelZoom className="dispatch-leaflet-map">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>'
          url={tileUrl}
          maxZoom={19}
        />
        <FitPoints players={players} />
        {players.length===1&&<Circle center={[players[0].latitude,players[0].longitude]} radius={players[0].accuracy} interactive={false} />}
        {players.map((player) => (
          <Marker
            key={player.playerId}
            position={[player.latitude, player.longitude]}
            icon={playerIcon(player)}
          >
            <Popup>
              <strong>{player.teamName}</strong><br />
              {player.playerName}<br />
              Точность: ±{Math.round(player.accuracy)} м<br />
              Получено: {new Date(player.receivedAt).toLocaleTimeString()}<br />
              Сигнал: {player.signalStatus === "fresh" ? "свежий" : "устаревает"}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
      <div className="dispatch-map-legend">
        <span>Маркеры — последние добровольно отправленные точки игроков.</span>
        <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Сообщить об ошибке карты</a>
      </div>
    </div>
  );
}
