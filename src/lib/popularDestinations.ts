import type { Station } from "@/types/route";
import { normalizeStopName } from "@/lib/stopPosition";
import type { StationGroup } from "@/lib/directRoutes";

/**
 * 길찾기 "인기 목적지" 알약.
 *
 * 부르는 이름과 실제 정류장 이름이 다르다. "전주한옥마을"이라는 정류장은 없고
 * "전동성당.한옥마을"에 서며, "전주월드컵경기장"은 검색 결과가 0개다. 예전에는 부르는
 * 이름을 그대로 검색해서 6곳 모두 바로 선택되지 않았다. 그래서 목적지마다 실제로 내릴
 * 정류장 이름을 적어 둔다(2026-12-27 정류장 목록 기준). 정류장 ID가 아니라 이름을
 * 적는 이유는 정류장 데이터를 다시 받아 ID가 바뀌어도 그대로 쓰기 위해서다.
 */
export interface PopularDestination {
  /** 알약과 도착 칸에 보이는 이름 */
  label: string;
  /** 정류장 검색에 넣을 말. stops가 모두 이 검색 한 번에 나와야 한다. */
  query: string;
  /** 이 목적지로 갈 때 내리는 정류장 이름 */
  stops: string[];
}

export const POPULAR_DESTINATIONS: PopularDestination[] = [
  { label: "전주한옥마을", query: "한옥마을", stops: ["전동성당.한옥마을"] },
  {
    label: "전북대학교",
    query: "전북대학교",
    stops: [
      "전북대학교.농협앞",
      "전북대학교.소나무한의원앞",
      "전북대학교.덕진성당앞",
      "전북대학교.한나여성병원앞",
    ],
  },
  { label: "전주역", query: "전주역", stops: ["전주역첫마중길", "동부대로전주역"] },
  {
    label: "고속버스터미널",
    query: "고속버스터미널",
    stops: ["고속버스터미널입구.전북일보사", "고속버스터미널.불교회관", "고속버스터미널후문"],
  },
  { label: "전주월드컵경기장", query: "월드컵경기장", stops: ["월드컵경기장", "월드컵경기장남문"] },
  { label: "덕진공원", query: "덕진공원", stops: ["기린대로덕진공원"] },
];

/** 검색 결과에서 목적지에 해당하는 정류장만 한 묶음으로. 하나도 없으면 null이다. */
export function destinationGroup(
  destination: PopularDestination,
  found: Station[],
): StationGroup | null {
  const wanted = new Set(destination.stops.map(normalizeStopName));
  const stations = found.filter((s) => wanted.has(normalizeStopName(s.name)));
  return stations.length > 0 ? { name: destination.label, stations } : null;
}
