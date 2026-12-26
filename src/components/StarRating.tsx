import { useState } from "react";

interface Props {
  value: number | null;
  onChange?: (next: number | null) => void;
  size?: number;
  readonly?: boolean;
  showNumber?: boolean;
}

const STAR_PATH =
  "M12 2.8 14.9 8.7l6.5.9-4.7 4.6 1.1 6.5L12 17.6l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.8Z";

export default function StarRating({
  value,
  onChange,
  size = 18,
  readonly = false,
  showNumber = true,
}: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;

  return (
    <div
      className={`star-rating ${readonly ? "readonly" : ""}`}
      onMouseLeave={() => setHover(null)}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const fill = shown >= star ? 1 : shown >= star - 0.5 ? 0.5 : 0;
        return (
          <span key={star} className="star-slot" style={{ width: size, height: size }}>
            <svg width={size} height={size} viewBox="0 0 24 24" className="star-base">
              <path d={STAR_PATH} />
            </svg>
            {fill > 0 && (
              <span className="star-fill-clip" style={{ width: `${fill * 100}%` }}>
                <svg width={size} height={size} viewBox="0 0 24 24" className="star-filled">
                  <path d={STAR_PATH} />
                </svg>
              </span>
            )}
            {!readonly && onChange && (
              <>
                <button
                  type="button"
                  className="star-hit left"
                  title={`${star - 0.5} 星`}
                  onMouseEnter={() => setHover(star - 0.5)}
                  onClick={() => onChange(value === star - 0.5 ? null : star - 0.5)}
                />
                <button
                  type="button"
                  className="star-hit right"
                  title={`${star} 星`}
                  onMouseEnter={() => setHover(star)}
                  onClick={() => onChange(value === star ? null : star)}
                />
              </>
            )}
          </span>
        );
      })}
      {showNumber && (
        <span className="star-num">
          {value !== null ? `${value.toFixed(1)}` : readonly ? "未评分" : "点击评分"}
        </span>
      )}
    </div>
  );
}
