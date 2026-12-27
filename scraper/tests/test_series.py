from jav_scraper.series import parse_javbus_series_page, parse_javdb_series_page


def test_parse_javbus_series_page():
    sample_html = """
    <html><body>
      <div id="waterfall">
        <a class="movie-box" href="https://www.javbus.com/SDDE-660">
          <div class="photo-frame"><img src="/pics/thumb/8k1a.jpg" title="洗脳ドリル 第1弾"></div>
          <div class="photo-info"><span>洗脳ドリル 第1弾<br><date>SDDE-660</date> / <date>2021-12-09</date></span></div>
        </a>
        <a class="movie-box" href="https://www.javbus.com/SDDE-661">
          <div class="photo-frame"><img src="/pics/thumb/8k1b.jpg" title="SDDE-661 洗脳ドリル 第2弾"></div>
          <div class="photo-info"><span>洗脳ドリル 第2弾<br><date>SDDE-661</date> / <date>2022-01-13</date></span></div>
        </a>
      </div>
      <a id="next" href="/series/p3i/2">下一頁</a>
    </body></html>
    """
    entries, next_url = parse_javbus_series_page(sample_html, "https://www.javbus.com/series/p3i")
    assert len(entries) == 2
    assert entries[0].number == "SDDE-660"
    assert entries[0].release_date == "2021-12-09"
    assert entries[0].cover_url == "https://www.javbus.com/pics/thumb/8k1a.jpg"
    assert entries[1].number == "SDDE-661"
    assert entries[1].title == "洗脳ドリル 第2弾"
    assert next_url == "https://www.javbus.com/series/p3i/2"


def test_parse_javdb_series_page():
    sample_html = """
    <html><body>
      <div class="movie-list">
        <a class="box" href="/v/abc123">
          <div class="cover"><img data-src="https://c0.jdbstatic.com/thumbs/ab/abc123.jpg" /></div>
          <div class="video-title"><strong>SSIS-001</strong> 新人 debut</div>
          <div class="meta">2021-02-19</div>
        </a>
      </div>
      <a class="pagination-next" href="/series/xyz?page=2">Next</a>
    </body></html>
    """
    entries, next_url = parse_javdb_series_page(sample_html, "https://javdb.com/series/xyz")
    assert len(entries) == 1
    assert entries[0].number == "SSIS-001"
    assert entries[0].title == "新人 debut"
    assert entries[0].release_date == "2021-02-19"
    assert next_url == "https://javdb.com/series/xyz?page=2"
