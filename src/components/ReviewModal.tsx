import { useState } from "react";
import { formatTime } from "../format";
import Icon from "../icons";
import type { VideoReview } from "../types";
import StarRating from "./StarRating";

interface Props {
  videoPath: string;
  videoTitle: string;
  existing: VideoReview | null;
  currentTimePos?: number | null;
  onSave: (review: VideoReview) => void;
  onDelete: (videoPath: string) => void;
  onClose: () => void;
}

const PRESET_TAGS = ["佳作", "治愈", "烧脑", "视觉盛宴", "值得重看", "催泪", "轻松下饭", "纪录片"];

export default function ReviewModal({
  videoPath,
  videoTitle,
  existing,
  currentTimePos,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const [rating, setRating] = useState<number | null>(existing?.rating ?? null);
  const [recommended, setRecommended] = useState<boolean | null>(existing?.recommended ?? null);
  const [shortReview, setShortReview] = useState(existing?.shortReview ?? "");
  const [fullReview, setFullReview] = useState(existing?.fullReview ?? "");
  const [favoriteScenes, setFavoriteScenes] = useState(existing?.favoriteScenes ?? "");
  const [quotes, setQuotes] = useState(existing?.quotes ?? "");
  const [feelings, setFeelings] = useState(existing?.feelings ?? "");
  const [tags, setTags] = useState(existing?.tags ?? "");

  const addTag = (tag: string) => {
    const current = tags
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!current.includes(tag)) {
      setTags([...current, tag].join(", "));
    }
  };

  const insertTimestamp = () => {
    if (currentTimePos == null) return;
    const stamp = `[${formatTime(currentTimePos)}] `;
    setFavoriteScenes((prev) => (prev ? `${prev}\n${stamp}` : stamp));
  };

  const handleSave = () => {
    onSave({
      videoPath,
      rating,
      shortReview,
      fullReview,
      favoriteScenes,
      quotes,
      feelings,
      recommended,
      tags,
      updatedAt: existing?.updatedAt ?? 0,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card review-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>评分与观影评价</h2>
            <small className="modal-sub" title={videoTitle}>{videoTitle}</small>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="modal-body review-body">
          <div className="review-top-row">
            <div className="review-rating-block">
              <label>评分（支持半星）</label>
              <StarRating value={rating} onChange={setRating} size={24} />
            </div>

            <div className="review-rec-block">
              <label>是否推荐</label>
              <div className="rec-btns">
                <button
                  type="button"
                  className={recommended === true ? "active-rec" : ""}
                  onClick={() => setRecommended(recommended === true ? null : true)}
                >
                  <Icon name="thumbUp" size={14} /> 推荐
                </button>
                <button
                  type="button"
                  className={recommended === false ? "active-unrec" : ""}
                  onClick={() => setRecommended(recommended === false ? null : false)}
                >
                  <Icon name="thumbDown" size={14} /> 不推荐
                </button>
              </div>
            </div>
          </div>

          <div className="form-field">
            <label>个人短评（一句话总结）</label>
            <input
              value={shortReview}
              onChange={(e) => setShortReview(e.target.value)}
              placeholder="用一两句话概括看完后的第一印象…"
            />
          </div>

          <div className="form-field">
            <label>标签（逗号分隔，用于个人统计分析）</label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="例如：科幻, 值得重看, 治愈"
            />
            <div className="tag-presets">
              {PRESET_TAGS.map((t) => (
                <button key={t} type="button" className="mini-btn" onClick={() => addTag(t)}>
                  + {t}
                </button>
              ))}
            </div>
          </div>

          <div className="form-field">
            <label>完整观后感</label>
            <textarea
              rows={4}
              value={fullReview}
              onChange={(e) => setFullReview(e.target.value)}
              placeholder="记录剧情亮点、节奏、镜头、配乐或你的深度思考…"
            />
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <div className="label-row">
                <label>喜欢的片段</label>
                {currentTimePos != null && (
                  <button type="button" className="mini-btn" onClick={insertTimestamp}>
                    + 插入当前时间 ({formatTime(currentTimePos)})
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={favoriteScenes}
                onChange={(e) => setFavoriteScenes(e.target.value)}
                placeholder="例如：[12:34] 雨夜长镜头非常惊艳"
              />
            </div>

            <div className="form-field">
              <label>经典台词</label>
              <textarea
                rows={3}
                value={quotes}
                onChange={(e) => setQuotes(e.target.value)}
                placeholder="摘录打动你的台词或旁白…"
              />
            </div>
          </div>

          <div className="form-field">
            <label>个人感受 / 观看心境</label>
            <input
              value={feelings}
              onChange={(e) => setFeelings(e.target.value)}
              placeholder="例如：深夜一个人看完很平静、被最后十分钟打动…"
            />
          </div>
        </div>

        <div className="modal-footer">
          {existing ? (
            <button
              className="danger-btn"
              onClick={() => {
                onDelete(videoPath);
                onClose();
              }}
            >
              删除评价
            </button>
          ) : (
            <span />
          )}
          <div className="row-ops">
            <button onClick={onClose}>取消</button>
            <button className="primary" onClick={handleSave}>
              保存评价
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
