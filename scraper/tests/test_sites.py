"""Unit tests for site HTML parsers using deterministic mock HTML fixtures."""

from __future__ import annotations

from jav_scraper.base import AsyncHttpClient
from jav_scraper.config import ScraperConfig
from jav_scraper.sites.avsox import AvsoxScraper
from jav_scraper.sites.fanza import FanzaScraper
from jav_scraper.sites.fc2 import FC2Scraper
from jav_scraper.sites.jav321 import Jav321Scraper
from jav_scraper.sites.javbus import JavBusScraper
from jav_scraper.sites.javdb import JavDBScraper
from jav_scraper.sites.javlibrary import JavLibraryScraper
from jav_scraper.sites.mgstage import MGStageScraper

FANZA_HTML = """
<html><body>
  <h1 id="title">新人NO.1STYLE 三上悠亜AVデビュー</h1>
  <div id="sample-video">
    <a name="package-image" href="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg">
      <img src="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001ps.jpg" />
    </a>
  </div>
  <div class="mg-b20 lh4"><p>これはテストのあらすじです。</p></div>
  <table class="mg-b20">
    <tr><td>配信開始日：</td><td>2021/02/19</td></tr>
    <tr><td>収録時間：</td><td>120分</td></tr>
    <tr><td>出演者：</td><td><span id="performer"><a href="/a1">三上悠亜</a></span></td></tr>
    <tr><td>監督：</td><td><a href="/d1">さもあり</a></td></tr>
    <tr><td>シリーズ：</td><td><a href="/s1">新人NO.1STYLE</a></td></tr>
    <tr><td>メーカー：</td><td><a href="/m1">S1 NO.1 STYLE</a></td></tr>
    <tr><td>レーベル：</td><td><a href="/l1">S1</a></td></tr>
    <tr><td>ジャンル：</td><td><a href="/g1">単体作品</a><a href="/g2">ハイビジョン</a></td></tr>
  </table>
  <p class="d-review__average"><strong>4.62</strong></p>
  <div id="sample-image-block">
    <img src="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001-1.jpg" />
    <img src="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001-2.jpg" />
  </div>
  <script>var sample = "https://cc3001.dmm.co.jp/litevideo/freepv/s/ssi/ssis00001/ssis00001_mhb_w.mp4";</script>
</body></html>
"""

JAVDB_HTML = """
<html><body>
  <h2 class="title is-4">
    <strong>SSIS-001</strong>
    <strong class="current-title">SSIS-001 中文测试标题</strong>
    <span class="origin-title">新人NO.1STYLE 三上悠亜AVデビュー</span>
  </h2>
  <img class="video-cover" src="https://c0.jdbstatic.com/covers/ab/ab123.jpg" />
  <nav class="panel movie-panel-info">
    <div class="panel-block"><strong>日期:</strong><span class="value">2021-02-19</span></div>
    <div class="panel-block"><strong>時長:</strong><span class="value">120 分鐘</span></div>
    <div class="panel-block"><strong>導演:</strong><span class="value"><a>さもあり</a></span></div>
    <div class="panel-block"><strong>片商:</strong><span class="value"><a>S1 NO.1 STYLE</a></span></div>
    <div class="panel-block"><strong>發行:</strong><span class="value"><a>S1</a></span></div>
    <div class="panel-block"><strong>系列:</strong><span class="value"><a>新人NO.1STYLE</a></span></div>
    <div class="panel-block"><strong>評分:</strong><span class="value">4.45分, 由500人評價</span></div>
    <div class="panel-block"><strong>類別:</strong><span class="value"><a>單體作品</a><a>美少女</a></span></div>
    <div class="panel-block"><strong>演員:</strong><span class="value">
      <a href="/actors/1">三上悠亚</a><strong class="symbol female">♀</strong>
      <a href="/actors/2">男优A</a><strong class="symbol male">♂</strong>
    </span></div>
  </nav>
  <div class="preview-images">
    <a class="tile-item" href="https://c0.jdbstatic.com/samples/1.jpg"></a>
  </div>
  <div id="magnets-content">
    <a href="magnet:?xt=urn:btih:JAVDBHASH001">HD</a>
  </div>
</body></html>
"""

JAVBUS_HTML = """
<html><body>
  <div class="container">
    <h3>SSIS-001 JavBus 中文标题</h3>
    <a class="bigImage" href="/pics/cover/8abc_b.jpg"><img src="/pics/cover/8abc_b.jpg" /></a>
    <div class="info">
      <p><span class="header">發行日期:</span> 2021-02-19</p>
      <p><span class="header">長度:</span> 120分鐘</p>
      <p><span class="header">導演:</span> <a href="/director/1">さもあり</a></p>
      <p><span class="header">製作商:</span> <a href="/studio/1">S1 NO.1 STYLE</a></p>
      <p><span class="header">發行商:</span> <a href="/label/1">S1</a></p>
      <p><span class="header">系列:</span> <a href="/series/1">新人NO.1STYLE</a></p>
      <span class="genre"><a href="/g/1">單體作品</a></span>
      <span class="genre"><a href="/g/2">高清</a></span>
    </div>
    <div id="star-div">
      <a class="avatar-box" href="/star/1">
        <img src="/pics/actress/mikami.jpg" title="三上悠亚" />
        <span>三上悠亚</span>
      </a>
    </div>
    <div id="sample-waterfall">
      <a class="sample-box" href="https://pics.dmm.co.jp/sample/1.jpg"></a>
    </div>
    <table id="magnet-table">
      <tr><td><a href="magnet:?xt=urn:btih:JAVBUSHASH001">Magnet</a></td></tr>
    </table>
  </div>
  <script>var gid = 12345; var uc = 0; var img = '/pics/cover/8abc_b.jpg';</script>
</body></html>
"""

JAVLIBRARY_HTML = """
<html><body>
  <div id="video_title"><h3><a href="#">SSIS-001 JavLib中文标题</a></h3></div>
  <img id="video_jacket_img" src="//pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg" />
  <div id="video_date"><table><tr><td class="text">2021-02-19</td></tr></table></div>
  <div id="video_length"><span class="text">120</span></div>
  <div id="video_director"><span class="director"><a>さもあり</a></span></div>
  <div id="video_maker"><span class="maker"><a>S1 NO.1 STYLE</a></span></div>
  <div id="video_label"><span class="label"><a>S1</a></span></div>
  <div id="video_review"><span class="score">(9.15)</span></div>
  <div id="video_genres"><span class="genre"><a>单体作品</a></span></div>
  <div id="video_cast"><span class="star"><a>三上悠亚</a></span></div>
</body></html>
"""

MGSTAGE_HTML = """
<html><body>
  <h1 class="tag">素人テストタイトル</h1>
  <a id="EnlargeImage" href="https://image.mgstage.com/images/nanpatv/200gana/2345/pb_e_200gana-2345.jpg"></a>
  <p class="txt introduction">素人の説明テキスト</p>
  <table class="detail_data">
    <tr><th>出演：</th><td><a href="/a">みお</a></td></tr>
    <tr><th>メーカー：</th><td>ナンパTV</td></tr>
    <tr><th>収録時間：</th><td>65min</td></tr>
    <tr><th>配信開始日：</th><td>2023/05/01</td></tr>
    <tr><th>シリーズ：</th><td>ナンパTV</td></tr>
    <tr><th>レーベル：</th><td>ナンパTV</td></tr>
    <tr><th>ジャンル：</th><td><a>素人</a><a>美少女</a></td></tr>
  </table>
  <td class="review"><span>4.2</span></td>
</body></html>
"""

JAV321_HTML = """
<html><body>
  <div class="panel-heading"><h3>JAV321 テストタイトル</h3></div>
  <div class="panel-body">
    <img class="img-responsive" src="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001ps.jpg" />
    <div class="col-md-9">
      女优: <a href="/star/1">三上悠亜</a>
      标签: <a href="/genre/1">単体作品</a>
      厂商: <a href="/company/1">S1</a>
      发行日期: 2021-02-19
      播放时长: 120 分钟
      平均评分: 4.5
    </div>
    <div class="row"><div class="col-md-12">JAV321 剧情简介</div></div>
  </div>
</body></html>
"""

AVSOX_HTML = """
<html><body>
  <div class="container">
    <h3>010123-001 无码测试标题</h3>
    <a class="bigImage" href="https://avsox.click/cover/010123-001.jpg"></a>
    <div class="info">
      <p><span class="header">发行时间:</span> 2023-01-01</p>
      <p><span class="header">长度:</span> 58分钟</p>
      <p><span class="header">制作商:</span></p><p><a>一本道</a></p>
      <span class="genre"><a>无码</a></span>
    </div>
    <div id="avatar-waterfall">
      <a class="avatar-box"><img src="https://avsox.click/actress/1.jpg" /><span>无码女优A</span></a>
    </div>
  </div>
</body></html>
"""

FC2_HTML = """
<html><body>
  <div class="items_article_headerInfo">
    <h3>FC2 個人撮影テスト</h3>
    <ul><li>by <a href="/users/test">個人撮影セラー</a></li></ul>
  </div>
  <div class="items_article_MainitemThumb">
    <img src="//storage.contents.fc2.com/1234567.jpg" />
  </div>
  <div class="items_article_Releasedate"><p>販売日 : 2024/03/15</p></div>
  <p class="items_article_info">01:05:10</p>
  <section class="items_article_TagArea">
    <a class="tag tagTag">個人撮影</a>
    <a class="tag tagTag">素人</a>
  </section>
  <section class="items_article_Explain"><p>FC2の説明</p></section>
</body></html>
"""


def _dummy_http() -> AsyncHttpClient:
    return AsyncHttpClient(ScraperConfig())


def test_fanza_html_parser() -> None:
    scraper = FanzaScraper(_dummy_http(), ScraperConfig())
    movie = scraper.parse_detail_html(
        FANZA_HTML, "SSIS-001", "https://www.dmm.co.jp/digital/videoa/-/detail/=/cid=ssis00001/"
    )
    assert movie is not None
    assert movie.title == "新人NO.1STYLE 三上悠亜AVデビュー"
    assert movie.cover == "https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg"
    assert movie.poster == "https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001ps.jpg"
    assert movie.plot == "これはテストのあらすじです。"
    assert movie.actors == ["三上悠亜"]
    assert movie.director == "さもあり"
    assert movie.studio == "S1 NO.1 STYLE"
    assert movie.publisher == "S1"
    assert movie.series == "新人NO.1STYLE"
    assert movie.runtime == 120
    assert movie.release_date == "2021-02-19"
    assert movie.score == 4.62
    assert movie.preview_pics == [
        "https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001jp-1.jpg",
        "https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001jp-2.jpg",
    ]
    assert movie.preview_video and movie.preview_video.endswith(".mp4")


def test_javdb_html_parser() -> None:
    scraper = JavDBScraper(_dummy_http(), ScraperConfig())
    movie = scraper.parse_detail_html(JAVDB_HTML, "SSIS-001", "https://javdb.com/v/abc")
    assert movie is not None
    assert movie.title == "中文测试标题"
    assert movie.origin_title == "新人NO.1STYLE 三上悠亜AVデビュー"
    assert movie.actors == ["三上悠亚"]  # male actor filtered out
    assert movie.score == 4.45
    assert movie.runtime == 120
    assert movie.release_date == "2021-02-19"
    assert movie.magnet == "magnet:?xt=urn:btih:JAVDBHASH001"


def test_javbus_html_parser() -> None:
    scraper = JavBusScraper(_dummy_http(), ScraperConfig())
    movie = scraper.parse_detail_html(JAVBUS_HTML, "SSIS-001", "https://www.javbus.com/SSIS-001")
    assert movie is not None
    assert movie.title == "JavBus 中文标题"
    assert movie.cover == "https://www.javbus.com/pics/cover/8abc_b.jpg"
    assert movie.poster == "https://www.javbus.com/pics/thumb/8abc.jpg"
    assert movie.actors == ["三上悠亚"]
    assert movie.actors_photo == {"三上悠亚": "https://www.javbus.com/pics/actress/mikami.jpg"}
    assert movie.magnet == "magnet:?xt=urn:btih:JAVBUSHASH001"
    assert movie.uncensored is False


def test_other_sites_html_parsers() -> None:
    cfg = ScraperConfig()
    http = _dummy_http()

    lib = JavLibraryScraper(http, cfg).parse_detail_html(
        JAVLIBRARY_HTML, "SSIS-001", "https://www.javlibrary.com/cn/?v=javli"
    )
    assert lib is not None and lib.score == 9.15 and lib.cover and lib.cover.startswith("https://")

    mgs = MGStageScraper(http, cfg).parse_detail_html(
        MGSTAGE_HTML, "200GANA-2345", "https://www.mgstage.com/product/product_detail/200GANA-2345/"
    )
    assert mgs is not None and mgs.runtime == 65 and mgs.release_date == "2023-05-01"
    assert mgs.poster and "pf_o1_" in mgs.poster

    j321 = Jav321Scraper(http, cfg).parse_detail_html(
        JAV321_HTML, "SSIS-001", "https://www.jav321.com/video/ssis00001"
    )
    assert j321 is not None and j321.cover and j321.cover.endswith("pl.jpg")

    avsox = AvsoxScraper(http, cfg).parse_detail_html(
        AVSOX_HTML, "010123-001", "https://avsox.click/cn/movie/xyz"
    )
    assert avsox is not None and avsox.uncensored is True and avsox.actors == ["无码女优A"]

    fc2 = FC2Scraper(http, cfg).parse_fc2_html(
        FC2_HTML, "FC2-PPV-1234567", "https://adult.contents.fc2.com/article/1234567/"
    )
    assert fc2 is not None and fc2.runtime == 65 and fc2.release_date == "2024-03-15"
    assert fc2.cover == "https://storage.contents.fc2.com/1234567.jpg"
