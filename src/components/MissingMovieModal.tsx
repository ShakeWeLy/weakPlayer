import { useEffect, useState } from "react";
import { resolveMediaSrc } from "../format";
import Icon from "../icons";
import type { SeriesCatalogItem } from "../types";

interface Props {
  item: SeriesCatalogItem;
  loadingDetail: boolean;
  onClose: () => void;
  onFetchDetail: (seriesName: string, number: string) => void;
  onSelectActor: (name: string) => void;
  onSelectStudio: (name: string) => void;
  onSelectTag: (tag: string) => void;
  onCopyText: (text: string, label: string) => void;
}

export default function MissingMovieModal({
  item,
  loadingDetail,
  onClose,
  onFetchDetail,
  onSelectActor,
  onSelectStudio,
  onSelectTag,
  onCopyText,
}: Props) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [trailerError, setTrailerError] = useState(false);

  const coverSrc = resolveMediaSrc(item.coverPath ?? item.coverUrl);
  const previewPics = item.previewPics
    .map((p) => resolveMediaSrc(p))
    .filter((p): p is string => Boolean(p));

  useEffect(() => {
    if (previewIdx === null || previewPics.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewIdx(null);
      else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPreviewIdx((i) => (i === null ? null : (i - 1 + previewPics.length) % previewPics.length));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPreviewIdx((i) => (i === null ? null : (i + 1) % previewPics.length));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewIdx, previewPics.length]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card detail-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>系列缺失作品 · {item.number}</h2>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="modal-body detail-body">
          <div className="detail-hero">
            <div className="detail-poster">
              {coverSrc ? (
                <img src={coverSrc} alt={item.title || item.number} />
              ) : (
                <div className="poster-placeholder">
                  <Icon name="film" size={32} />
                  <span>{item.number}</span>
                </div>
              )}
              <span className="pill missing-pill missing-detail-badge">本地缺失</span>
            </div>

            <div className="detail-hero-info">
              <h3 className="missing-detail-title">{item.title || item.number}</h3>

              <div className="detail-badges">
                <span className="mini-tag number-tag">{item.number}</span>
                <span className="mini-tag">系列：{item.seriesName}</span>
                {item.releaseDate && <span className="mini-tag">{item.releaseDate}</span>}
                {item.source && <span className="mini-tag">来源：{item.source}</span>}
              </div>

              <div className="detail-primary-actions">
                <button
                  className="primary"
                  disabled={loadingDetail}
                  onClick={() => onFetchDetail(item.seriesName, item.number)}
                >
                  <Icon name="wand" size={14} />
                  {loadingDetail
                    ? "正在获取完整详情…"
                    : item.detailLoaded
                      ? "刷新完整详情"
                      : "获取完整详情（演员/剧情/磁力/剧照）"}
                </button>
                <button onClick={() => onCopyText(item.number, "番号")}>
                  复制番号
                </button>
                {item.magnet && (
                  <button onClick={() => onCopyText(item.magnet!, "磁力链接")}>
                    复制磁力链接
                  </button>
                )}
                {item.url && (
                  <button onClick={() => onCopyText(item.url!, "源站链接")}>
                    复制源站链接
                  </button>
                )}
              </div>
            </div>
          </div>

          <section className="settings-group cinema-meta-section">
            <h3>作品详细信息</h3>
            {!item.detailLoaded && item.actors.length === 0 && !item.plot ? (
              <p className="muted-tip">
                当前仅从系列目录页获取了基础条目信息（番号、封面、标题与发行日期）。点击上方「获取完整详情」可按需抓取演员、剧情简介、类型标签、官方预览图、预告片与磁力链接并缓存到本地。
              </p>
            ) : (
              <div className="cinema-meta-body">
                {item.actors.length > 0 && (
                  <div className="cinema-actors-row">
                    {item.actors.map((actor) => (
                      <button
                        key={actor}
                        type="button"
                        className="actor-chip"
                        onClick={() => {
                          onClose();
                          onSelectActor(actor);
                        }}
                        title={`查看 ${actor} 的本地作品`}
                      >
                        <span className="actor-chip-init">{actor.slice(0, 1)}</span>
                        <span>{actor}</span>
                      </button>
                    ))}
                  </div>
                )}

                {item.plot && <p className="cinema-plot">{item.plot}</p>}

                <dl className="detail-grid cinema-meta-grid">
                  {item.releaseDate && (
                    <>
                      <dt>发行日期</dt>
                      <dd>{item.releaseDate}</dd>
                    </>
                  )}
                  {item.studio && (
                    <>
                      <dt>制作商</dt>
                      <dd>
                        <button
                          type="button"
                          className="link-chip"
                          onClick={() => {
                            onClose();
                            onSelectStudio(item.studio!);
                          }}
                        >
                          {item.studio}
                        </button>
                      </dd>
                    </>
                  )}
                </dl>

                {item.genres.length > 0 && (
                  <div className="cinema-genres">
                    {item.genres.map((g) => (
                      <button
                        key={g}
                        type="button"
                        className="genre-chip"
                        onClick={() => {
                          onClose();
                          onSelectTag(g);
                        }}
                      >
                        #{g}
                      </button>
                    ))}
                  </div>
                )}

                {previewPics.length > 0 && (
                  <div className="cinema-preview-wrap">
                    <small className="cinema-subhead">
                      官方预览图（{previewPics.length} 张 · 点击放大）
                    </small>
                    <div className="cinema-preview-strip">
                      {previewPics.slice(0, 16).map((pic, i) => (
                        <button
                          key={`${pic}-${i}`}
                          type="button"
                          className="cinema-preview-thumb"
                          onClick={() => setPreviewIdx(i)}
                        >
                          <img src={pic} alt={`剧照 ${i + 1}`} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {trailerOpen && item.previewVideo && (
                  <div className="cinema-trailer-box">
                    <div className="cinema-trailer-head">
                      <strong>官方预告片预览</strong>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          setTrailerOpen(false);
                          setTrailerError(false);
                        }}
                      >
                        收起预告片
                      </button>
                    </div>
                    {trailerError ? (
                      <p className="muted-tip">预告片加载受阻，可点击下方复制链接使用外部播放器打开。</p>
                    ) : (
                      <video
                        className="cinema-trailer-video"
                        src={item.previewVideo}
                        controls
                        autoPlay
                        playsInline
                        onError={() => setTrailerError(true)}
                      />
                    )}
                  </div>
                )}

                {item.previewVideo && (
                  <div className="cinema-meta-foot">
                    <button
                      type="button"
                      className="mini-btn primary"
                      onClick={() => {
                        setTrailerError(false);
                        setTrailerOpen((v) => !v);
                      }}
                    >
                      <Icon name="play" size={12} />
                      {trailerOpen ? "收起预告片" : "内嵌播放预告片"}
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => onCopyText(item.previewVideo!, "预告片地址")}
                    >
                      复制预告片 URL
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {previewIdx !== null && previewPics[previewIdx] && (
        <div className="lightbox" onClick={() => setPreviewIdx(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <div className="lightbox-title-col">
                <strong>
                  {item.number} · 官方剧照 ({previewIdx + 1} / {previewPics.length})
                </strong>
                <small>使用键盘 ← / → 切换</small>
              </div>
              <div className="row-ops">
                {previewPics.length > 1 && (
                  <>
                    <button
                      className="small"
                      onClick={() =>
                        setPreviewIdx((previewIdx - 1 + previewPics.length) % previewPics.length)
                      }
                    >
                      ← 上一张
                    </button>
                    <button
                      className="small"
                      onClick={() => setPreviewIdx((previewIdx + 1) % previewPics.length)}
                    >
                      下一张 →
                    </button>
                  </>
                )}
                <button className="icon-btn" onClick={() => setPreviewIdx(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>
            <div className="lightbox-img-wrap">
              <img src={previewPics[previewIdx]} alt={`剧照 ${previewIdx + 1}`} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
