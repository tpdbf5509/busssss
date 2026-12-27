import { parseTimeToMinutes } from "@/lib/interval";

export interface ScheduleCell {
  time: string;
  isPast: boolean;
  /** 지금 이후 가장 가까운 출발 하나만 true다. */
  isNext: boolean;
}

/**
 * 시간표 각 칸의 "이미 지난 시각 / 다음 출발" 여부를 계산합니다.
 *
 * 시각을 그냥 분으로 바꿔 지금과 비교하면 자정을 넘겨 운행하는 노선에서
 * 어긋난다. 막차가 "00:20"이면 그 값은 20분이라 새벽이 아닌 이상 늘 "아직
 * 안 옴"으로 뜨고, 반대로 0시 10분에 열어보면 그날 낮의 모든 시각이 아직
 * 안 온 것으로 보인다. 목록은 첫차부터 순서대로이므로, 시각이 앞 시각보다
 * 크게 작아지는 지점을 자정으로 보고 24시간을 더해 하나의 연속된 시간축으로
 * 편 뒤 비교한다.
 *
 * 단순히 "작아지면 자정"으로 보지 않고 12시간 이상 뒤로 뛴 경우만 자정으로
 * 인정한다 — 원본 시간표가 정렬돼 있지 않을 때 그 뒤 전부가 다음 날로
 * 밀리는 걸 막는다.
 */
export function markSchedule(times: string[], now = new Date()): ScheduleCell[] {
  const DAY = 24 * 60;
  let offset = 0;
  let prev = -1;

  const minutes = times.map((time) => {
    const m = parseTimeToMinutes(time);
    if (Number.isNaN(m)) return NaN;
    if (prev !== -1 && prev - m > 12 * 60) offset += DAY;
    prev = m;
    return m + offset;
  });

  // 지금 시각도 같은 축에 올린다. 자정을 넘긴 운행이 있고 지금이 첫차보다
  // 이르면, 지금은 어제 시작한 운행의 연장선(+24시간) 위에 있는 것이다.
  const first = minutes.find((m) => !Number.isNaN(m));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowOnAxis =
    offset > 0 && first !== undefined && nowMin < first ? nowMin + DAY : nowMin;

  // 예전에는 앞으로 15분 안의 출발을 모두 칠해서 어느 것이 바로 다음인지 알 수 없었다.
  const next = minutes.indexOf(Math.min(...minutes.filter((m) => m >= nowOnAxis)));
  return times.map((time, i) => ({ time, isPast: minutes[i] < nowOnAxis, isNext: i === next }));
}
